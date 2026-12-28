import { AsyncLocalStorage } from "node:async_hooks";
import type { IncomingMessage, ServerResponse } from "node:http";
import { HasPermission } from "@antelopejs/interface-dms/permissions";
import { Logging } from "@antelopejs/interface-core/logging";
import {
  contextOf,
  type Identity,
  identify,
  keepAccessFor,
  missingPermission,
  originOf,
} from "./bridge/access";
import { type Change, recordChange } from "./bridge/changes";
import { serveExport } from "./bridge/export";
import { permissionIdOf, registerPage } from "./bridge/pages";
import {
  type Action,
  type DeclaredRoute,
  offeredActions,
  type Page,
} from "./page";
import { Refusal } from "./refusal";
import { type ListQuery, readListQuery, readValues, type Values } from "./rows";

const NOT_FOUND = 404;
const MISMATCH = 412;
const PROTOCOL = { header: "x-dms-ui-protocol", version: "1.0" };

/** A request the DMS let through, as the code of the application reads it. */
export interface DmsRequest extends Identity {
  page: Page;
  /** What a list asks for. */
  query: ListQuery;
  /** The rows the request names. */
  ids: string[];
  /** The values to write, checked against the columns. Empty on a request that writes none. */
  values: Values;
}

interface Running extends DmsRequest {
  message: IncomingMessage;
  reply: ServerResponse;
}

const requests = new AsyncLocalStorage<Running>();

export interface Incoming {
  message: IncomingMessage;
  reply: ServerResponse;
  /** The body the framework has read. */
  body: unknown;
}

function assertProtocol({ headers }: IncomingMessage): void {
  const sent = headers[PROTOCOL.header];
  if (sent === undefined || /^1\.\d+$/.test(String(sent))) return;
  throw new Refusal(MISMATCH, {
    code: "dms_protocol_mismatch",
    server: PROTOCOL.version,
    dashboard: sent,
  });
}

/** Checks that the member may do `action`, and reads what they asked for. Throws a `Refusal` otherwise. */
export async function openRequest(
  page: Page,
  action: Action,
  { message, reply, body }: Incoming,
): Promise<DmsRequest> {
  assertProtocol(message);
  const context = contextOf(message, reply);
  const { permissions, ...identity } = await identify(context);
  const permissionId = permissionIdOf(page, action);
  if (!(await HasPermission(permissions, permissionId)))
    throw missingPermission(permissionId);
  const { searchParams } = context.url;
  const isWrite = action === "create" || action === "update";
  const request: Running = {
    ...identity,
    page,
    query: readListQuery(page, searchParams),
    ids: searchParams.getAll("id"),
    values: isWrite ? readValues(page, body, action === "create") : {},
    message,
    reply,
  };
  return request;
}

const isRunning = (request: DmsRequest): request is Running =>
  "message" in request;

/** Runs the code of a route, so that the rows it saves are known as the member's. */
export function runRequest<T>(request: DmsRequest, route: () => T): T {
  return isRunning(request) ? requests.run(request, route) : route();
}

/** What PostgreSQL says of an id its column cannot hold: not of its type, or too large. */
const UNREADABLE = new Set<unknown>(["22P02", "22003"]);

/** The rows a request names. An id the database cannot read names none. */
export async function namedRows<Row>(read: PromiseLike<Row[]>): Promise<Row[]> {
  try {
    return await read;
  } catch (error) {
    if (error instanceof Error && "code" in error && UNREADABLE.has(error.code))
      return [];
    throw error;
  }
}

/** The one row a request names, or a 404 when there is none. */
export function onlyRow<Row>([row]: Row[]): Row {
  if (row === undefined) throw new Refusal(NOT_FOUND, "Not Found");
  return row;
}

/**
 * Refuses to save a row of another workspace than the member's, whatever query
 * read it. The helpers of each ORM call it before they write.
 */
export function assertOwnWorkspace(page: Page, workspace: string): void {
  const request = requests.getStore();
  if (!request || page.table.shared || request.workspace.id === workspace)
    return;
  throw new Refusal(NOT_FOUND, "Not Found");
}

export type RowChange = Pick<Change, "action" | "id" | "before" | "after"> & {
  workspace: string;
};

/**
 * Tells the DMS that a row was written: open dashboards show it, and the
 * history keeps it. The ORM helpers call it for the rows an application saves.
 * Call it for a write they cannot see, such as a query that updates many rows.
 */
export function changed(page: Page, row: RowChange): void {
  const request = requests.getStore();
  const at = new Date();
  const record = async () => {
    const { member, message, reply } = request ?? {};
    const [tab] = [message?.headers["x-realtime-session"]].flat();
    await recordChange(page, "application", {
      ...row,
      page: page.id,
      at,
      member,
      origin: message && reply && (await originOf(contextOf(message, reply))),
      tab: tab,
    });
  };
  void record().catch((error: unknown) => {
    Logging.Error(
      `[@antelopejs/host] a write of ${page.id} was not recorded:`,
      error,
    );
  });
}

export interface PagesOptions {
  /**
   * How many seconds the application may keep what the DMS said of a member, 10
   * by default. A sign-out or a lost permission counts at once on the server it
   * goes through, and that much later on the others. 0 asks on each request, at
   * a quarter of the speed or less.
   */
  keepsAccessFor?: number;
}

/** Adds the pages to the dashboard. Throws when a route of one is not checked, before anything is served. */
export async function openPages(
  pages: Page[],
  routes: DeclaredRoute[],
  { keepsAccessFor = 10 }: PagesOptions = {},
): Promise<void> {
  keepAccessFor(keepsAccessFor);
  const offered = pages.map((page) => offeredActions(page, routes));
  for (const [index, page] of pages.entries()) {
    await registerPage(page, offered[index]);
    serveExport(page);
  }
}
