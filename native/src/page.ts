import { z } from "zod";

/** What a member may do to the rows of a table, and the last segment of the address that does it. */
export const ADDRESSES = {
  list: { method: "GET", path: "list" },
  get: { method: "GET", path: "get" },
  create: { method: "POST", path: "new" },
  update: { method: "PUT", path: "edit" },
  delete: { method: "DELETE", path: "delete" },
} as const;
export type Action = keyof typeof ADDRESSES;
export const ACTIONS = ["list", "get", "create", "update", "delete"] as const;

const shared = {
  label: z.string(),
  /** A row cannot be saved without it. */
  required: z.boolean().optional(),
  sort: z.boolean().optional(),
  filter: z.boolean().optional(),
};

const Column = z.discriminatedUnion("type", [
  z.strictObject({
    ...shared,
    type: z.literal("text"),
    /** The search box looks in it. */
    search: z.boolean().optional(),
    max: z.number().optional(),
  }),
  z.strictObject({
    ...shared,
    type: z.literal("number"),
    integer: z.boolean().optional(),
    min: z.number().optional(),
    max: z.number().optional(),
  }),
  z.strictObject({
    ...shared,
    type: z.literal("choice"),
    choices: z.array(
      z.strictObject({
        value: z.string(),
        label: z.string(),
        icon: z.string().optional(),
      }),
    ),
  }),
]);
export type Column = z.infer<typeof Column>;

const Table = z.strictObject({
  /** Where the application answers for the rows: `<url>/list`, `/get`, `/new`, `/edit` and `/delete`. */
  url: z.string().startsWith("/"),
  /** The key of a row's id. */
  id: z.string().default("id"),
  columns: z.record(z.string(), Column),
  /** The column that names a row. */
  title: z.string(),
  /** The columns whose values the history keeps. It always keeps which ones changed. */
  history: z.array(z.string()).default([]),
  /** Every workspace sees the same rows. Without it, a member sees the rows of their own. */
  shared: z.boolean().default(false),
  /** Members who hold the permission may download the rows as a file. */
  export: z.boolean().default(false),
  searchPlaceholder: z.string().optional(),
  pageSize: z.number().default(10),
});

const Entry = {
  name: z.string(),
  description: z.string().optional(),
  icon: z.string().optional(),
  order: z.number().optional(),
};

/**
 * A page of the dashboard over a table of the application. It is JSON: an
 * application in any language sends the same one to the DMS.
 */
export const Page = z.strictObject({
  ...Entry,
  /** The menu section and the page in it, such as `fleet.vehicles`: its address and the root of its permissions. */
  id: z.string().regex(/^[a-z][\w-]*\.[a-z][\w-]*$/),
  section: z.strictObject(Entry),
  table: Table,
});
export type Page = z.infer<typeof Page>;
export type PageOptions = z.input<typeof Page>;

/** Checks a page as it is written, so a mistake stops the application. */
export function definePage(options: PageOptions): Page {
  const page = Page.parse(options);
  const { columns, title, history } = page.table;
  for (const name of [title, ...history])
    if (!Object.hasOwn(columns, name))
      throw new Error(`${page.id} names "${name}", which is not a column`);
  return page;
}

/** A route of the application under the address of a table. */
export interface DeclaredRoute {
  method: string;
  path: string;
  /** What its check asks for, and on which page. Undefined when nothing checks the member. */
  check?: { page: Page; action: Action };
}

/**
 * The actions the routes of a table offer. Throws when a route under its
 * address is checked by nobody, or for another action than its address does:
 * the application must not start.
 */
export function offeredActions(page: Page, routes: DeclaredRoute[]): Action[] {
  const { url } = page.table;
  const offered = new Set<Action>();
  for (const { method, path, check } of routes) {
    if (path !== url && !path.startsWith(`${url}/`)) continue;
    if (check?.page !== page)
      throw new Error(
        `${method} ${path} is open to everyone: check an action of ${page.id} on it`,
      );
    const { action } = check;
    const expected = ADDRESSES[action];
    if (path === `${url}/${expected.path}` && method === expected.method) {
      offered.add(action);
      continue;
    }
    const other = ACTIONS.find(
      (name) => path === `${url}/${ADDRESSES[name].path}`,
    );
    if (other)
      throw new Error(`${method} ${path} checks "${action}" of ${page.id}`);
  }
  for (const needed of ["list", "get"] as const)
    if (!offered.has(needed))
      throw new Error(
        `${page.id} has no route ${ADDRESSES[needed].method} ${url}/${ADDRESSES[needed].path}`,
      );
  return ACTIONS.filter((action) => offered.has(action));
}
