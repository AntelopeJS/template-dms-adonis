import { createHash, timingSafeEqual } from "node:crypto";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import {
  Controller,
  HTTPResult,
  JSONBody,
  Parameter,
  Post,
  Put,
} from "@antelopejs/interface-api";
import { z } from "zod";
import { contextOf, identify } from "./bridge/access";
import { Change, recordChange } from "./bridge/changes";
import { serveExport } from "./bridge/export";
import { allowedActions, registerPage } from "./bridge/pages";
import { ACTIONS, Page } from "./page";
import { Refusal } from "./refusal";

const FORBIDDEN = 403;
const NOT_FOUND = 404;
const CONFLICT = 409;
/** An application sends a change again when it got no answer. */
const KEYS_KEPT = 10_000;

/** The applications that run beside the DMS, by their name. */
const Apps = z.record(
  z.string(),
  z.strictObject({
    /** Opens no session: it lets the application add its pages and report its writes. */
    key: z.string().min(32),
    /** Where the DMS reaches the application, to export its rows. */
    url: z.url({ protocol: /^https?$/ }),
  }),
);
export type Apps = z.infer<typeof Apps>;

const Pages = z.array(
  z.object({ page: Page, offered: z.array(z.enum(ACTIONS)) }),
);

const Access = z.object({
  page: z.string(),
  authorization: z.string().optional(),
});

const Changes = z.array(z.object({ key: z.uuid(), change: Change }));

let apps: Apps = {};
const owned = new Map<string, { app: string; page: Page; sent: string }>();
const received = new Set<string>();

const digest = (text: string) => createHash("sha256").update(text).digest();

/** Lets in one of the applications of the configuration, and returns its name. */
function appOf(credential: string | undefined): string {
  const [name = "", key = ""] = credential?.split(":") ?? [];
  const expected = Object.hasOwn(apps, name) ? apps[name]?.key : undefined;
  if (!expected || !timingSafeEqual(digest(key), digest(expected)))
    throw new HTTPResult(FORBIDDEN, { code: "unknown_app" });
  return name;
}

function pageOf(app: string, id: string): Page {
  const entry = owned.get(id);
  if (entry?.app !== app)
    throw new HTTPResult(NOT_FOUND, { code: "unknown_page" });
  return entry.page;
}

function read<T>(schema: z.ZodType<T>, body: unknown): T {
  const { data, error } = schema.safeParse(body);
  if (error) throw new HTTPResult(400, { message: z.prettifyError(error) });
  return data;
}

function isFirst(key: string): boolean {
  if (received.has(key)) return false;
  received.add(key);
  for (const oldest of received) {
    if (received.size <= KEYS_KEPT) break;
    received.delete(oldest);
  }
  return true;
}

/** The protocol of an application that runs beside the DMS, in any language. `PROTOCOL.md` describes it. */
export class NativeApi extends Controller("/dms/native") {
  /** The pages of the application, sent when it starts and again when the DMS has forgotten them. */
  @Put("/pages")
  async pages(
    @Parameter("x-dms-app", "header") credential: string | undefined,
    @JSONBody() body: unknown,
  ) {
    const app = appOf(credential);
    const pages = read(Pages, body);
    for (const { page } of pages) {
      const owner = owned.get(page.id)?.app ?? app;
      if (owner !== app)
        throw new HTTPResult(CONFLICT, { code: "page_of_another_app" });
    }
    for (const { page, offered } of pages) {
      const sent = JSON.stringify({ page, offered });
      if (owned.get(page.id)?.sent === sent) continue;
      await registerPage(page, offered);
      serveExport(page, new URL(apps[app]?.url ?? "").origin);
      owned.set(page.id, { app, page, sent });
    }
    return { registered: pages.length };
  }

  /** Who a credential belongs to, and what they may do on a page. */
  @Post("/access")
  async access(
    @Parameter("x-dms-app", "header") credential: string | undefined,
    @JSONBody() body: unknown,
  ) {
    const app = appOf(credential);
    const { page: id, authorization } = read(Access, body);
    const page = pageOf(app, id);
    const message = new IncomingMessage(new Socket());
    message.headers.authorization = authorization;
    try {
      const context = contextOf(message, new ServerResponse(message));
      const { permissions, member, workspace } = await identify(context);
      const actions = await allowedActions(page, permissions);
      return { member, workspace, actions };
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      return { refusal: { status: error.status, body: error.body } };
    }
  }

  /** The rows the application wrote. A change already received is not recorded twice. */
  @Post("/changes")
  async changes(
    @Parameter("x-dms-app", "header") credential: string | undefined,
    @JSONBody() body: unknown,
  ) {
    const app = appOf(credential);
    const changes = read(Changes, body).map((sent) => ({
      ...sent,
      page: pageOf(app, sent.change.page),
    }));
    for (const { key, change, page } of changes)
      if (isFirst(key)) await recordChange(page, app, change);
    return { recorded: changes.length };
  }
}

/** Serves the applications of the configuration, from now on. Importing this file adds the addresses they call. */
export function serveApps(configured: Apps): void {
  apps = Apps.parse(configured);
}
