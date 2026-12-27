import type { IncomingMessage, ServerResponse } from "node:http";
import {
  Controller,
  type CorsConfig,
  HandlerPriority,
  HTTPResult,
  IsHTTPResult,
  type RequestContext,
} from "@antelopejs/interface-api";
import { Logging } from "@antelopejs/interface-core/logging";
import { z } from "zod";
import { applyCors } from "./cors";
import { invokeRoute, type RouteAnswer } from "./invoke-route";
import { type AroundMode, RouteTable, type SelectedRoute } from "./route-table";
import { segmentsOf } from "./route-tree";

const hasMessage = (value: unknown): value is { message: unknown } =>
  typeof value === "object" && value !== null && "message" in value;

const isText = (value: unknown): value is string | undefined =>
  value === undefined || typeof value === "string";

/** The path is read as the client sent it: a framework may have rewritten `request.url`'s escapes. */
const urlOf = ({ url = "/", headers }: IncomingMessage) =>
  URL.parse(url, `http://${headers.host ?? "localhost"}`);

/** Puts `answer` in the response's place and keeps the headers set so far. */
function replaceResponse(context: RequestContext, answer: HTTPResult): void {
  const { response } = context;
  if (response === answer) return;
  for (const [name, value] of Object.entries(response.getHeaders()))
    answer.addHeader(name, value);
  context.response = answer;
}

function settle(context: RequestContext, answer: RouteAnswer): void {
  if (IsHTTPResult(answer)) replaceResponse(context, answer);
  else if (context.response.isStream())
    replaceResponse(context, new HTTPResult(200, answer));
  else {
    context.response.setBody(answer);
    context.response.setStatus(200);
  }
}

/** The answer to what a route threw: a thrown `HTTPResult` itself, or a 500 with the message of any other error. */
const ThrownAnswer = z.unknown().transform((error) => {
  const cause = hasMessage(error) ? (error.message ?? error) : error;
  if (IsHTTPResult(cause)) return cause;
  return isText(cause)
    ? new HTTPResult(500, cause)
    : new HTTPResult(500, JSON.stringify(cause), "application/json");
});

function copyOf(response: HTTPResult): HTTPResult {
  const copy = new HTTPResult(
    response.getStatus(),
    response.getBody(),
    response.getContentType(),
  );
  for (const [name, value] of Object.entries(response.getHeaders()))
    copy.addHeader(name, value);
  return copy;
}

function send(
  { response, rawRequest }: RequestContext,
  target: ServerResponse,
): void {
  if (response.isStream())
    response
      .getWriteStream(response.getContentType(), response.getStatus())
      .on("error", (error) => {
        Logging.Error("[@antelopejs/host] an answer broke off:", error);
        target.destroy();
      });
  if (rawRequest.method === "HEAD") response.sendHeadResponse(target);
  else response.sendResponse(target);
}

/** A client may send the request again: nothing ran for it. */
const CLOSING = new HTTPResult(503, "error.server_stopping");
CLOSING.addHeader("Retry-After", "1");

/** Answers requests from the routes the modules registered, the way `@antelopejs/api` does. */
export class HttpRoutes {
  readonly table = new RouteTable();
  private readonly running = new Set<Promise<void>>();
  private readonly open = new Set<ServerResponse>();
  private isClosing = false;

  /** CORS is a prefix like the others, so a module may answer a public address before it. */
  constructor(public cors: CorsConfig) {
    this.table.register("@antelopejs/host:cors", {
      mode: "prefix",
      method: "any",
      location: "/",
      priority: HandlerPriority.HIGHEST,
      controller: Controller(""),
      properties: {},
      parameters: [
        { provider: (context: RequestContext) => context, modifiers: [] },
      ],
      callback: (context: RequestContext) => applyCors(this.cors, context),
    });
  }

  private async runAround(
    mode: Exclude<AroundMode, "monitor">,
    { methods }: SelectedRoute,
    context: RequestContext,
  ): Promise<boolean> {
    const path = segmentsOf(context.url.pathname);
    for (const match of this.table.around(mode, methods, path)) {
      const answer = await invokeRoute(match, context);
      if (!answer) continue;
      settle(context, answer);
      return true;
    }
    return false;
  }

  private async run(
    selected: SelectedRoute,
    context: RequestContext,
  ): Promise<void> {
    const { match } = selected;
    if (!match) {
      context.response = new HTTPResult(404, "Not Found");
      if (context.rawRequest.method !== "OPTIONS") return;
    }
    if (await this.runAround("prefix", selected, context)) return;
    if (!match) return;
    const answer = await invokeRoute(match, context);
    if (!context.response.isStream()) settle(context, answer);
    await this.runAround("postfix", selected, context);
  }

  /** Monitors see a copy of the answer and change nothing: one that fails is logged. */
  private async runMonitors(
    { methods }: SelectedRoute,
    context: RequestContext,
  ): Promise<void> {
    const path = segmentsOf(context.url.pathname);
    const monitors = this.table.around("monitor", methods, path);
    if (monitors.length === 0) return;
    const seen = { ...context, response: copyOf(context.response) };
    for (const match of monitors)
      try {
        await invokeRoute(match, seen);
      } catch (error) {
        Logging.Error("[@antelopejs/host] a monitor failed:", error);
      }
  }

  private async answer(
    request: IncomingMessage,
    response: ServerResponse,
    url: URL,
  ): Promise<void> {
    const method = request.method?.toLowerCase() ?? "get";
    const selected = this.table.select(method, segmentsOf(url.pathname));
    const context: RequestContext = {
      rawRequest: request,
      rawResponse: response,
      url,
      routeParameters: {},
      response: new HTTPResult(),
      ...(selected.match && { matchedRoute: selected.match.route }),
    };
    try {
      await this.run(selected, context);
    } catch (error) {
      context.error = error;
      replaceResponse(context, ThrownAnswer.parse(error));
    }
    await this.runMonitors(selected, context);
    send(context, response);
  }

  /** Whether a route answers this address, for a server that must choose who does. */
  serves(request: IncomingMessage): boolean {
    const url = urlOf(request);
    return url !== null && this.table.answers(segmentsOf(url.pathname));
  }

  /** Answers one request of a Node server. Never rejects. */
  async serve(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    const url = urlOf(request);
    if (!url) return new HTTPResult(400, "Bad Request").sendResponse(response);
    if (this.isClosing) return CLOSING.sendResponse(response);
    const answer = this.answer(request, response, url).catch(
      (error: unknown) => {
        Logging.Error("[@antelopejs/host] an answer could not be sent:", error);
        response.destroy();
      },
    );
    this.running.add(answer);
    this.open.add(response);
    response.once("close", () => this.open.delete(response));
    await answer;
    this.running.delete(answer);
  }

  /** Answers 503 from now on, and returns once the requests already running are answered. A stream counts as answered when it opens. */
  async close(): Promise<void> {
    this.isClosing = true;
    await Promise.all(this.running);
  }

  /** Cuts the answers still open, such as a stream its module did not end: a server cannot stop before they close. */
  abort(): void {
    for (const response of this.open) response.destroy();
  }
}
