import { HTTPResult, type RequestContext } from "@antelopejs/interface-api";
import { GetMetadata } from "@antelopejs/interface-core";
import {
  type DataControllerInstance,
  GetDataControllerMeta,
} from "@antelopejs/interface-data-api";
import {
  type Parameters,
  Query,
  Validation,
} from "@antelopejs/interface-data-api/components";
import type {
  DataAPIMeta,
  StoredRow,
} from "@antelopejs/interface-data-api/metadata";
import type {
  ValueProxy,
  ValueProxyOrValue,
} from "@antelopejs/interface-database";
import {
  type RowActionRule,
  SearchableMeta,
} from "@antelopejs/interface-dms/base";
import {
  getTableViewMetaFor,
  storedRowIdKey,
} from "@antelopejs/interface-dms/base/table-view/internal/meta";

type Condition = ValueProxyOrValue<boolean>;
type SearchFilter = NonNullable<DataAPIMeta["filters"][string]>;

const MIN_SEARCH_LENGTH = 2;
const DEFAULT_PAGE_SIZE = 10;

const isSettled = (condition: Condition): condition is boolean =>
  typeof condition === "boolean";

function either(a: Condition, b: Condition): Condition {
  if (isSettled(a)) return a || b;
  if (isSettled(b)) return b || a;
  return a.or(b);
}

function selectRows(
  table: DataControllerInstance,
  context: RequestContext,
  params: Parameters.ListParameters,
) {
  const meta = GetDataControllerMeta(table);
  const model = Query.GetModel(table, meta);
  const [listed, , deferredJoined] = Query.List(
    table,
    meta,
    model.table,
    context,
    params.sortKey ? [params.sortKey, params.sortDirection] : undefined,
    params.filters,
    model.database,
  );
  const search = context.url.searchParams.get("search") ?? "";
  const fields = GetMetadata(meta.target, SearchableMeta).getSearchableFields();
  const columns = getTableViewMetaFor(table).columns;
  const isSearching =
    search.length >= MIN_SEARCH_LENGTH && Object.keys(fields).length > 0;
  const query = isSearching
    ? listed.filter((row: ValueProxy<StoredRow>) =>
        Object.entries(fields)
          .map(([field, mode]) => {
            const type = columns[field]?.type;
            const matches: SearchFilter | undefined = type?.filter.bind(type);
            if (!matches) return false;
            return matches(
              Object.assign({}, context, { this: table }),
              row.key(field),
              field,
              search,
              mode,
              row,
            );
          })
          .reduce(either, false),
      )
    : listed;
  return { meta, model, query, deferredJoined };
}

/** The `interface-dms/base/table-view` contract: listing, counting and deleting rows with our own queries. */
export const tableImplementation = {
  listWithSearch: async (
    table: DataControllerInstance,
    context: RequestContext,
    params: Parameters.ListParameters,
  ) => {
    const { meta, model, query, deferredJoined } = selectRows(
      table,
      context,
      params,
    );
    const offset = params.offset || 0;
    const limit = params.limit || DEFAULT_PAGE_SIZE;
    const [rows, total] = await Promise.all([
      Query.ListPage(model.database, meta, query, {
        offset,
        limit,
        filters: params.filters,
        sortKey: params.sortKey,
        pluck: meta.pluck[params.pluckMode ?? "list"],
        noForeign: params.noForeign,
        deferredJoined,
      }).run(),
      query.count().run(),
    ]);
    const results = await Promise.all(
      rows.map((row) => {
        const stored = model.constructor.fromDatabase(row);
        if (!stored) throw new HTTPResult(500, "error.empty_row");
        Validation.Unlock(table, meta, stored);
        return Query.ReadProperties(table, meta, stored);
      }),
    );
    Validation.ClearInternal(meta, results);
    return { results, total, offset, limit };
  },
  countWithSearch: async (
    table: DataControllerInstance,
    context: RequestContext,
    params: Parameters.ListParameters,
  ) => ({
    total: await selectRows(table, context, params).query.count().run(),
  }),
  deleteRows: async (
    table: DataControllerInstance,
    _context: RequestContext,
    ids: string | string[],
  ) => {
    const model = Query.GetModel(table, GetDataControllerMeta(table));
    return model.table
      .getAll([ids].flat(), storedRowIdKey(table))
      .delete()
      .run();
  },
  fetchRowForGuard: async (
    table: DataControllerInstance,
    id: string,
    idField: string,
  ) => {
    const model = Query.GetModel(table, GetDataControllerMeta(table));
    const [row] = await model.table.getAll([id], idField).run();
    return row;
  },
  validateRowsAgainstRule: async (
    _table: DataControllerInstance,
    ids: string[],
    rule: RowActionRule | undefined,
  ) => {
    if (rule) throw new HTTPResult(501, "error.row_rules_not_served");
    return { eligibleIds: ids, rejectedIds: [] };
  },
};

/** Realtime is out of the slice: a write tells nobody, and a table reads its rows when asked. */
export const tableRealtimeImplementation = {
  internal: {
    PublishMutation: async () => undefined,
    AcquirePresence: async () => undefined,
  },
};
