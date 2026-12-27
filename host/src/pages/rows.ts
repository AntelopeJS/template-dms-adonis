import { z } from "zod";
import type { Column, Page } from "./page";
import { Refusal } from "./refusal";

const BAD_REQUEST = 400;
/** The dashboard asks for up to 200 rows at a time. */
const MOST_ROWS = 200;
/** The dashboard sends the search from the first letter, and a table answers it from the second. */
const SHORTEST_SEARCH = 2;

const MODES = [
  "is",
  "is_not",
  "contains",
  "not_contains",
  "greater_than",
  "greater_than_or_equal_to",
  "less_than",
  "less_than_or_equal_to",
  "is_empty",
  "is_not_empty",
] as const;
const Mode = z.enum(MODES);

/** How the dashboard may compare each type of column. */
const COMPARED: Record<Column["type"], RegExp> = {
  text: /^(?:is|is_not|contains|not_contains|is_empty|is_not_empty)$/,
  number: /^(?:is|is_not|greater_than.*|less_than.*|is_empty|is_not_empty)$/,
  choice: /^(?:is|is_not|is_empty|is_not_empty)$/,
};

export type Value = string | number | null;
export type Values = Record<string, Value>;

export interface Condition {
  column: string;
  mode: z.infer<typeof Mode>;
  value: string | number;
}

/** What a member asked of a list, already checked against the columns of the page. */
export interface ListQuery {
  search?: { text: string; columns: string[] };
  /** A row passes all of them. */
  conditions: Condition[];
  sort: { column: string; direction: "asc" | "desc" };
  offset: number;
  limit: number;
  /** Only these rows, when the dashboard reads again the ones that changed. */
  ids?: string[];
}

const badRequest = (message: string) => new Refusal(BAD_REQUEST, { message });

const whole = (text: string | null, fallback: number) => {
  const value = Number(text ?? fallback);
  if (!Number.isInteger(value) || value < 0)
    throw badRequest(`"${text}" is not a whole number`);
  return value;
};

function conditionOf(name: string, column: Column, text: string): Condition {
  const [sent, ...rest] = text.split(":");
  const mode = Mode.safeParse(sent).data;
  if (!mode || !COMPARED[column.type].test(mode))
    throw badRequest(`"${sent}" does not compare ${name}`);
  const value = rest.join(":");
  if (column.type !== "number" || mode.endsWith("_empty"))
    return { column: name, mode, value };
  const number = Number(value);
  if (value.trim() === "" || Number.isNaN(number))
    throw badRequest(`${name} takes a number`);
  return { column: name, mode, value: number };
}

export function readListQuery(
  { table }: Page,
  parameters: URLSearchParams,
): ListQuery {
  const columns = Object.entries(table.columns);
  const text = parameters.get("search") ?? "";
  const searched = columns.flatMap(([name, column]) =>
    column.type === "text" && column.search ? [name] : [],
  );
  const conditions = columns.flatMap(([name, column]) =>
    column.filter
      ? parameters
          .getAll(`filter_${name}`)
          .map((sent) => conditionOf(name, column, sent))
      : [],
  );
  const column = parameters.get("sortKey") || table.title;
  if (column !== table.title && !table.columns[column]?.sort)
    throw badRequest(`"${column}" cannot be sorted`);
  const ids = parameters.getAll("ids");
  return {
    ...(text.length >= SHORTEST_SEARCH &&
      searched.length > 0 && { search: { text, columns: searched } }),
    conditions,
    sort: {
      column,
      direction: parameters.get("sortDirection") === "desc" ? "desc" : "asc",
    },
    offset: whole(parameters.get("offset"), 0),
    limit: Math.min(whole(parameters.get("limit"), table.pageSize), MOST_ROWS),
    ...(ids.length > 0 && { ids }),
  };
}

function schemaOf(column: Column): z.ZodType<Value> {
  if (column.type === "choice")
    return z.enum(column.choices.map(({ value }) => value));
  const { max = Number.MAX_SAFE_INTEGER } = column;
  if (column.type === "text")
    return z
      .string()
      .min(column.required ? 1 : 0)
      .max(max);
  return (column.integer ? z.int() : z.number())
    .min(column.min ?? Number.MIN_SAFE_INTEGER)
    .max(max);
}

/**
 * The values of a create or an update: the columns of the page and nothing
 * else, so a request cannot write a field the page does not show.
 */
export function readValues(
  { table }: Page,
  body: unknown,
  isNew: boolean,
): Values {
  const accepted = Object.entries(table.columns).map(([name, column]) => {
    const value = column.required
      ? schemaOf(column)
      : schemaOf(column).nullable();
    return [name, isNew && column.required ? value : value.optional()] as const;
  });
  const { data, error } = z
    .strictObject(Object.fromEntries(accepted))
    .safeParse(body);
  if (error)
    throw new Refusal(BAD_REQUEST, {
      message: "Some values are not accepted",
      errors: error.issues.map(({ path, message }) => ({
        field: path.join("."),
        message,
      })),
    });
  return Object.fromEntries(
    Object.entries(data).flatMap(([name, value]) =>
      value === undefined ? [] : [[name, value]],
    ),
  );
}

/** The text as it is written, for `LIKE`. */
export const likeText = (text: string | number) =>
  `%${String(text).replaceAll(/[\\%_]/g, String.raw`\$&`)}%`;

const Cell = z.union([z.string(), z.number()]).nullable().catch(null);

/** The id and the columns of a row, as the DMS reads them. */
export function valuesOf(
  { table }: Page,
  cells: ReadonlyMap<string, Value | boolean | object | undefined>,
): Values {
  return Object.fromEntries(
    [table.id, ...Object.keys(table.columns)].map((name) => [
      name,
      Cell.parse(cells.get(name)),
    ]),
  );
}
