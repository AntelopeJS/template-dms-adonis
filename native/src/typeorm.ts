import {
  Brackets,
  type DataSource,
  type EntitySubscriberInterface,
  type InsertEvent,
  type ObjectLiteral,
  type QueryRunner,
  type RemoveEvent,
  type Repository,
  type SelectQueryBuilder,
  type TransactionCommitEvent,
  type TransactionRollbackEvent,
  type TransactionStartEvent,
  type UpdateEvent,
} from "typeorm";
import {
  assertOwnWorkspace,
  type Condition,
  type DmsRequest,
  likeText,
  namedRows,
  onlyRow,
  type RowChange,
  valuesOf,
} from "@antelopejs/host/framework";
import { changed, type Page } from "@antelopejs/host/pages";

const COMPARISONS = {
  is: "= :value",
  is_not: "IS DISTINCT FROM :value",
  greater_than: "> :value",
  greater_than_or_equal_to: ">= :value",
  less_than: "< :value",
  less_than_or_equal_to: "<= :value",
  contains: "ILIKE :value",
  is_empty: "IS NULL",
  is_not_empty: "IS NOT NULL",
} as const;

/** The SQL of a condition, with a parameter of its own name. */
function conditionOn(
  alias: string,
  { column, mode, value }: Condition,
  index: number,
): [string, ObjectLiteral] {
  const key = `value${index}`;
  const field = `${alias}.${column}`;
  const sent = mode.endsWith("contains") ? likeText(value) : value;
  if (mode === "not_contains")
    return [
      `(${field} IS NULL OR ${field} NOT ILIKE :${key})`,
      { [key]: sent },
    ];
  return [
    `${field} ${COMPARISONS[mode].replace(":value", `:${key}`)}`,
    { [key]: sent },
  ];
}

/** Only the rows of the member's workspace, unless the page shares its rows. */
export function inWorkspace<Row extends ObjectLiteral>(
  query: SelectQueryBuilder<Row>,
  { page, workspace }: DmsRequest,
): SelectQueryBuilder<Row> {
  return page.table.shared
    ? query
    : query.andWhere(`${query.alias}.workspaceId = :workspace`, {
        workspace: workspace.id,
      });
}

/** Answers a list: the search, the filters, the sort and the page the member asked for. */
export async function listRows<Row extends ObjectLiteral>(
  repository: Repository<Row>,
  request: DmsRequest,
) {
  const { search, conditions, sort, offset, limit, ids } = request.query;
  const { id } = request.page.table;
  const query = inWorkspace(repository.createQueryBuilder("row"), request);
  if (search)
    query.andWhere(
      new Brackets((either) => {
        for (const column of search.columns)
          either.orWhere(`row.${column} ILIKE :search`);
      }),
      { search: likeText(search.text) },
    );
  for (const [index, condition] of conditions.entries())
    query.andWhere(...conditionOn("row", condition, index));
  if (ids) query.andWhere(`row.${id} IN (:...ids)`, { ids });
  const [results, total] = await query
    .orderBy(`row.${sort.column}`, sort.direction === "desc" ? "DESC" : "ASC")
    .addOrderBy(`row.${id}`)
    .skip(offset)
    .take(limit)
    .getManyAndCount();
  return { results, total, offset, limit };
}

/** Every row a request names: a member may delete several at once. */
export async function findRows<Row extends ObjectLiteral>(
  repository: Repository<Row>,
  request: DmsRequest,
): Promise<Row[]> {
  const { page, ids } = request;
  if (ids.length === 0) return [];
  return namedRows(
    inWorkspace(repository.createQueryBuilder("row"), request)
      .andWhere(`row.${page.table.id} IN (:...ids)`, { ids })
      .getMany(),
  );
}

/** The row a request names, or a 404 when the member's workspace has none. */
export const findRow = async <Row extends ObjectLiteral>(
  repository: Repository<Row>,
  request: DmsRequest,
) => onlyRow(await findRows(repository, request));

/**
 * Reports each row a repository saves or removes, once its transaction is
 * committed. TypeORM tells a subscriber nothing about the rows of
 * `repository.update()` and `delete()`: call `changed` for those.
 */
class Tracker implements EntitySubscriberInterface<ObjectLiteral> {
  /** What each open transaction wrote, the innermost last. */
  private readonly open = new WeakMap<QueryRunner, RowChange[][]>();

  constructor(
    private readonly entity: new () => object,
    private readonly page: Page,
  ) {}

  listenTo = () => this.entity;

  beforeInsert = ({ entity }: InsertEvent<ObjectLiteral>) => this.hold(entity);
  beforeUpdate = ({ databaseEntity }: UpdateEvent<ObjectLiteral>) =>
    this.hold(databaseEntity);
  beforeRemove = ({ databaseEntity }: RemoveEvent<ObjectLiteral>) =>
    this.hold(databaseEntity);

  afterInsert = ({ entity, queryRunner }: InsertEvent<ObjectLiteral>) =>
    this.report(queryRunner, "create", undefined, entity);
  afterUpdate = (event: UpdateEvent<ObjectLiteral>) => {
    const { databaseEntity, entity, queryRunner } = event;
    if (!databaseEntity) return;
    const after = { ...databaseEntity, ...entity };
    this.report(queryRunner, "update", databaseEntity, after);
  };
  afterRemove = ({ databaseEntity, queryRunner }: RemoveEvent<ObjectLiteral>) =>
    this.report(queryRunner, "delete", databaseEntity);

  afterTransactionStart = ({ queryRunner }: TransactionStartEvent) => {
    const written = this.open.get(queryRunner) ?? [];
    this.open.set(queryRunner, [...written, []]);
  };
  afterTransactionCommit = ({ queryRunner }: TransactionCommitEvent) => {
    const written = this.open.get(queryRunner) ?? [];
    const committed = written.pop() ?? [];
    const outer = written.at(-1);
    if (outer) outer.push(...committed);
    else for (const change of committed) changed(this.page, change);
  };
  afterTransactionRollback = ({ queryRunner }: TransactionRollbackEvent) => {
    this.open.get(queryRunner)?.pop();
  };

  private hold(row: ObjectLiteral | undefined): void {
    if (row) assertOwnWorkspace(this.page, String(row.workspaceId));
  }

  private report(
    queryRunner: QueryRunner,
    action: RowChange["action"],
    before?: ObjectLiteral,
    after?: ObjectLiteral,
  ): void {
    const read = (from: ObjectLiteral) =>
      valuesOf(this.page, new Map(Object.entries(from)));
    const row = after ?? before ?? {};
    const [id] = Object.values(read(row));
    const change = {
      action,
      id: String(id),
      workspace: String(row.workspaceId),
      ...(before && { before: read(before) }),
      ...(after && { after: read(after) }),
    };
    const written = this.open.get(queryRunner)?.at(-1);
    if (written) written.push(change);
    else changed(this.page, change);
  }
}

export function track(
  source: DataSource,
  entity: new () => object,
  page: Page,
): void {
  source.subscribers.push(new Tracker(entity, page));
}
