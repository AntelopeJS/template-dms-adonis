import {
  type AuditActor,
  type AuditEvent,
  type AuditOrigin,
  RecordAuditEvent,
} from "@antelopejs/interface-dms/audit-trail";
import { internal as realtime } from "@antelopejs/interface-dms/base/table-view/realtime";
import { z } from "zod";
import type { Page } from "../page";
import type { Values } from "../rows";
import { TABLE_KEY } from "./pages";

const Row = z.record(z.string(), z.union([z.string(), z.number(), z.null()]));

/** One row written, by a member or by the application itself. */
export const Change = z.strictObject({
  page: z.string(),
  action: z.enum(["create", "update", "delete"]),
  id: z.string(),
  before: Row.optional(),
  after: Row.optional(),
  workspace: z.string(),
  /** Absent when the application wrote the row outside a request. */
  member: z.strictObject({ id: z.string(), name: z.string() }).optional(),
  origin: z
    .strictObject({ ip: z.string(), userAgent: z.string().optional() })
    .optional(),
  /** The dashboard tab that made the write: it holds the row no longer. */
  tab: z.string().optional(),
  at: z.coerce.date(),
});
export type Change = z.infer<typeof Change>;

const EVENTS = {
  create: "created",
  update: "updated",
  delete: "deleted",
} as const;

const pick = (row: Values | undefined, names: string[]) =>
  row &&
  Object.fromEntries(
    names.flatMap((name) =>
      Object.hasOwn(row, name) ? [[name, row[name]]] : [],
    ),
  );

function auditOf(page: Page, app: string, change: Change): AuditEvent {
  const { columns, history, title } = page.table;
  const { before, after, member, origin } = change;
  const changedFields = Object.keys(columns).filter(
    (name) => (before?.[name] ?? null) !== (after?.[name] ?? null),
  );
  const kept = changedFields.filter((name) => history.includes(name));
  const label = history.includes(title) && (after ?? before)?.[title];
  const actor: AuditActor = member
    ? { kind: "user", ...member }
    : { kind: "system", id: app, name: app };
  const from: AuditOrigin = { surface: "dashboard", ...origin };
  return {
    tenantId: change.workspace,
    table: page.id,
    recordId: change.id,
    action: change.action,
    changedFields: change.action === "delete" ? [] : changedFields,
    before: pick(before, kept),
    after: pick(after, kept),
    ...(label && { recordLabel: String(label) }),
    actor,
    origin: member ? from : { surface: "automation" },
    page: {
      title: page.name,
      path: `/${page.id.replace(".", "/")}`,
      tableId: TABLE_KEY,
    },
    at: change.at,
  };
}

/** Tells the open dashboards that a row changed, and adds the write to the history. */
export async function recordChange(
  page: Page,
  app: string,
  change: Change,
): Promise<void> {
  const { member, tab, workspace } = change;
  const event = auditOf(page, app, change);
  const isUnchanged =
    change.action === "update" && event.changedFields.length === 0;
  await Promise.all([
    realtime.PublishMutation({
      controllerLocation: page.table.url,
      rowIdKey: page.table.id,
      eventType: EVENTS[change.action],
      ids: [change.id],
      sessionId: tab,
      actor: member && { id: member.id, displayName: member.name },
      tenantId: page.table.shared ? undefined : workspace,
    }),
    isUnchanged ? undefined : RecordAuditEvent(event),
  ]);
}
