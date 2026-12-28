import type {
  LucidModel,
  LucidRow,
  ModelQueryBuilderContract,
} from "@adonisjs/lucid/types/model";
import {
  assertOwnWorkspace,
  type Condition,
  type DmsRequest,
  likeText,
  namedRows,
  onlyRow,
  valuesOf,
} from "@antelopejs/host/framework";
import { changed, type Page, type Values } from "@antelopejs/host/pages";

type Query<Model extends LucidModel> = ModelQueryBuilderContract<
  Model,
  InstanceType<Model>
>;

const COMPARISONS = {
  is: "=",
  greater_than: ">",
  greater_than_or_equal_to: ">=",
  less_than: "<",
  less_than_or_equal_to: "<=",
} as const;

function narrow<Model extends LucidModel>(
  query: Query<Model>,
  { column, mode, value }: Condition,
): void {
  if (mode === "contains") void query.whereILike(column, likeText(value));
  else if (mode === "not_contains")
    void query.where((either) =>
      either
        .whereNull(column)
        .orWhereNot((not) => not.whereILike(column, likeText(value))),
    );
  else if (mode === "is_not")
    void query.where((either) =>
      either.whereNull(column).orWhereNot(column, value),
    );
  else if (mode === "is_empty") void query.whereNull(column);
  else if (mode === "is_not_empty") void query.whereNotNull(column);
  else void query.where(column, COMPARISONS[mode], value);
}

/** Only the rows of the member's workspace, unless the page shares its rows. */
export function inWorkspace<Model extends LucidModel>(
  query: Query<Model>,
  { page, workspace }: DmsRequest,
): Query<Model> {
  return page.table.shared ? query : query.where("workspaceId", workspace.id);
}

/** Answers a list: the search, the filters, the sort and the page the member asked for. */
export async function listRows<Model extends LucidModel>(
  query: Query<Model>,
  request: DmsRequest,
) {
  const { search, conditions, sort, offset, limit, ids } = request.query;
  const { id } = request.page.table;
  const rows = inWorkspace(query, request);
  if (search)
    void rows.where((either) => {
      for (const column of search.columns)
        void either.orWhereILike(column, likeText(search.text));
    });
  for (const condition of conditions) narrow(rows, condition);
  if (ids) void rows.whereIn(id, ids);
  const [results, [counted]] = await Promise.all([
    rows
      .clone()
      .orderBy(sort.column, sort.direction)
      .orderBy(id)
      .offset(offset)
      .limit(limit),
    rows.clone().count("* as total").pojo<{ total: string }>(),
  ]);
  return { results, total: Number(counted?.total), offset, limit };
}

/** Every row a request names: a member may delete several at once. */
export const findRows = <Model extends LucidModel>(
  query: Query<Model>,
  request: DmsRequest,
): Promise<InstanceType<Model>[]> =>
  namedRows(
    inWorkspace(query, request).whereIn(request.page.table.id, request.ids),
  );

/** The row a request names, or a 404 when the member's workspace has none. */
export const findRow = async <Model extends LucidModel>(
  query: Query<Model>,
  request: DmsRequest,
) => onlyRow(await findRows(query, request));

/** Reports each row the model creates, saves or deletes, once its transaction is committed. */
export function track(model: LucidModel, page: Page): void {
  const { id, shared } = page.table;
  const before = new WeakMap<LucidRow, Values>();
  const workspaceOf = ({ $attributes }: LucidRow) =>
    String($attributes.workspaceId ?? "");
  const hold = (row: LucidRow) => {
    if (!shared) assertOwnWorkspace(page, workspaceOf(row));
    before.set(row, valuesOf(page, new Map(Object.entries(row.$original))));
  };
  const report =
    (action: "create" | "update" | "delete") => (row: LucidRow) => {
      const after = valuesOf(page, new Map(Object.entries(row.$attributes)));
      const change = {
        action,
        id: String(row.$attributes[id]),
        workspace: workspaceOf(row),
        ...(action !== "create" && { before: before.get(row) }),
        ...(action !== "delete" && { after }),
      };
      if (row.$trx) row.$trx.after("commit", () => changed(page, change));
      else changed(page, change);
    };
  model.boot();
  model.before("save", hold);
  model.before("delete", hold);
  model.after("create", report("create"));
  model.after("update", report("update"));
  model.after("delete", report("delete"));
}
