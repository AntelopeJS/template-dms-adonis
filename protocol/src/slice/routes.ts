import {
  type IncomingMessage,
  type ServerResponse,
  STATUS_CODES,
} from "node:http";
import {
  type ComputedParameter,
  type ControllerClass,
  ControllerMeta,
  HTTPResult,
  IsHTTPResult,
  type RequestContext,
  type RouteHandler,
  runWithRequestPrincipal,
} from "@antelopejs/interface-api";
import { GetMetadata } from "@antelopejs/interface-core";
import { Logging } from "@antelopejs/interface-core/logging";

/** A request as a host hands it over. `rawBody` is set when the host already read the stream. */
export interface HostRequest {
  request: IncomingMessage;
  response: ServerResponse;
  rawBody?: Buffer;
}

type RouteParameters = Record<string, string>;
type ControllerInstance = InstanceType<ControllerClass>;

const segmentsOf = (path: string) => path.split("/").filter(Boolean);

/** How narrow a segment is, narrowest first: a literal, then `:name`, then `::rest`. */
function segmentRank(segment: string | undefined): number {
  if (segment?.startsWith("::")) return 2;
  return segment?.startsWith(":") ? 1 : 0;
}

function matchLocation(
  location: string,
  path: string[],
  isPrefix: boolean,
): RouteParameters | undefined {
  const parameters: RouteParameters = {};
  const pattern = segmentsOf(location);
  for (const [index, segment] of pattern.entries()) {
    if (segment.startsWith("::")) {
      if (index >= path.length) return undefined;
      parameters[segment.slice(2)] = path.slice(index).join("/");
      return parameters;
    }
    const value = path[index];
    if (value === undefined) return undefined;
    if (segment.startsWith(":")) parameters[segment.slice(1)] = value;
    else if (segment !== value) return undefined;
  }
  return isPrefix || pattern.length === path.length ? parameters : undefined;
}

function compareLocations(a: string, b: string): number {
  const [left, right] = [segmentsOf(a), segmentsOf(b)];
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const order = segmentRank(left[i]) - segmentRank(right[i]);
    if (order !== 0) return order;
  }
  return 0;
}

async function resolveParameter(
  parameter: ComputedParameter | null,
  context: RequestContext,
  controller: ControllerInstance,
) {
  if (!parameter?.provider) return undefined;
  let value: unknown;
  try {
    value = await parameter.provider.call(controller, context);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new HTTPResult(400, "error.invalid_body");
  }
  for (const modifier of parameter.modifiers)
    value = await modifier.call(controller, context, value);
  return value;
}

type ControllerInstances = Map<ControllerClass, Promise<ControllerInstance>>;

const controllers = new WeakMap<RequestContext, ControllerInstances>();

async function buildController(
  controllerClass: ControllerClass,
  context: RequestContext,
): Promise<ControllerInstance> {
  const controller = new controllerClass();
  const { computed_props } = GetMetadata(controllerClass, ControllerMeta);
  await Promise.all(
    Object.entries(computed_props).map(async ([key, parameter]) => {
      const value = await resolveParameter(parameter, context, controller);
      Object.assign(controller, { [key]: value });
    }),
  );
  return controller;
}

function controllerOf(
  controllerClass: ControllerClass,
  context: RequestContext,
): Promise<ControllerInstance> {
  const known: ControllerInstances = controllers.get(context) ?? new Map();
  controllers.set(context, known);
  const existing = known.get(controllerClass);
  if (existing) return existing;
  const built = buildController(controllerClass, context);
  known.set(controllerClass, built);
  return built;
}

const isText = (answer: unknown): answer is string | undefined =>
  answer === undefined || typeof answer === "string";

/** Runs a route and keeps what it answered, unless it streams. Whether it answered anything says if a prefix ends the request. */
async function answerWith(
  route: RouteHandler,
  context: RequestContext,
): Promise<boolean> {
  const controller = await controllerOf(route.controller, context);
  const args: unknown[] = await Promise.all(
    route.parameters.map((parameter) =>
      resolveParameter(parameter, context, controller),
    ),
  );
  const invoke = async () => {
    const answer: unknown = await route.callback.apply(controller, args);
    return answer;
  };
  const answer = context.principal
    ? await runWithRequestPrincipal(context.principal, invoke)
    : await invoke();
  if (route.mode !== "handler" && !answer) return false;
  if (context.response.isStream()) return true;
  if (IsHTTPResult(answer)) {
    for (const [name, header] of Object.entries(context.response.getHeaders()))
      answer.addHeader(name, header);
    context.response = answer;
    return true;
  }
  if (isText(answer)) context.response.setBody(answer);
  else context.response.setBody(JSON.stringify(answer), "application/json");
  context.response.setStatus(200);
  return true;
}

function errorResult(cause: unknown): HTTPResult {
  if (IsHTTPResult(cause)) return cause;
  if (cause instanceof Error && IsHTTPResult(cause.message))
    return cause.message;
  Logging.Error("[protocol] a route failed:", cause);
  return new HTTPResult(500, cause instanceof Error ? cause.message : "");
}

/**
 * The routes every `interface-api` controller registers, answered without
 * `@antelopejs/api`: the narrowest `handler` route wins, `prefix` and `postfix`
 * routes run around it by priority. `monitor` and `websocket` routes are
 * refused when they register, as this table never runs them.
 */
export class RouteTable {
  private readonly routes = new Map<string, RouteHandler>();

  register(id: string, route: RouteHandler): void {
    if (route.mode === "monitor" || route.mode === "websocket")
      throw new Error(
        `${route.mode} route ${route.location} cannot run on this host`,
      );
    this.routes.set(id, route);
  }

  unregister(id: string): void {
    this.routes.delete(id);
  }

  /** The addresses the table answers, for a host to mount beside its own: `:name` for a parameter, `*` for the rest of a path. */
  addresses(): string[] {
    const addresses = [...this.routes.values()]
      .filter(({ mode }) => mode === "handler")
      .map(({ location }) =>
        segmentsOf(location)
          .map((segment) => (segment.startsWith("::") ? "*" : segment))
          .join("/"),
      );
    return [...new Set(addresses)].map((address) => `/${address}`);
  }

  controller(controllerClass: ControllerClass, context: RequestContext) {
    return controllerOf(controllerClass, context);
  }

  private matching(mode: RouteHandler["mode"], method: string, path: string[]) {
    return [...this.routes.values()].flatMap((route) => {
      if (route.mode !== mode) return [];
      if (!["", "*", "any", method].includes(route.method.toLowerCase()))
        return [];
      const parameters = matchLocation(
        route.location,
        path,
        mode !== "handler",
      );
      return parameters ? [{ route, parameters }] : [];
    });
  }

  private async runAround(
    mode: "prefix" | "postfix",
    method: string,
    context: RequestContext,
  ): Promise<boolean> {
    const around = this.matching(
      mode,
      method,
      segmentsOf(context.url.pathname),
    ).sort((a, b) => (a.route.priority ?? 2) - (b.route.priority ?? 2));
    for (const { route, parameters } of around) {
      context.routeParameters = parameters;
      if (await answerWith(route, context)) return true;
    }
    return false;
  }

  private async run(method: string, context: RequestContext): Promise<void> {
    const path = segmentsOf(context.url.pathname);
    const [match] = this.matching("handler", method, path).sort((a, b) =>
      compareLocations(a.route.location, b.route.location),
    );
    if (!match) throw new HTTPResult(404, STATUS_CODES[404]);
    if (await this.runAround("prefix", method, context)) return;
    context.routeParameters = match.parameters;
    await answerWith(match.route, context);
    await this.runAround("postfix", method, context);
  }

  /** Answers one request; the host writes the result the way it writes its own. */
  async handle({
    request,
    response,
    rawBody,
  }: HostRequest): Promise<HTTPResult> {
    const context: RequestContext = {
      rawRequest: request,
      rawResponse: response,
      url: new URL(request.url ?? "/", "http://host"),
      routeParameters: {},
      response: new HTTPResult(),
      ...(rawBody && { body: Promise.resolve(rawBody) }),
    };
    const method = request.method?.toLowerCase() ?? "get";
    try {
      await this.run(method === "head" ? "get" : method, context);
    } catch (error) {
      return errorResult(error);
    }
    return context.response;
  }
}
