"""The rows of a SQLAlchemy model behind a page."""

from typing import Any

from sqlalchemy import ColumnElement, Select, event, func, inspect, or_, select
from sqlalchemy.exc import DBAPIError, StatementError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session

from .client import Dms, DmsRequest, current
from .page import Page
from .rows import Condition, Refusal

WORKSPACE = "workspace_id"
# What PostgreSQL says of an id its column cannot hold. SQLAlchemy itself refuses some before it sends them.
UNREADABLE = {"22P02", "22003"}


def _narrow(column: Any, condition: Condition) -> ColumnElement[bool]:
    value = condition.value
    match condition.mode:
        case "is":
            return column == value
        case "is_not":
            return column.is_distinct_from(value)
        case "contains":
            return column.icontains(value, autoescape=True)
        case "not_contains":
            return or_(column.is_(None), ~column.icontains(value, autoescape=True))
        case "greater_than":
            return column > value
        case "greater_than_or_equal_to":
            return column >= value
        case "less_than":
            return column < value
        case "less_than_or_equal_to":
            return column <= value
        case "is_empty":
            return column.is_(None)
        case _:
            return column.is_not(None)


def in_workspace[Row](model: type[Row], dms: DmsRequest) -> Select[tuple[Row]]:
    """Only the rows of the member's workspace, unless the page shares its rows."""
    rows = select(model)
    return rows if dms.page.table.shared else rows.where(getattr(model, WORKSPACE) == dms.workspace)


async def list_rows(session: AsyncSession, model: type, dms: DmsRequest) -> dict:
    """Answers a list: the search, the filters, the sort and the page the member asked for."""
    query, key = dms.query, getattr(model, dms.page.table.id)
    rows = in_workspace(model, dms)
    if query.search and query.searched:
        rows = rows.where(or_(*(getattr(model, name).icontains(query.search, autoescape=True) for name in query.searched)))
    for condition in query.conditions:
        rows = rows.where(_narrow(getattr(model, condition.column), condition))
    if query.ids:
        rows = rows.where(key.in_(query.ids))
    column = getattr(model, query.sort)
    page = rows.order_by(column.desc() if query.descending else column, key).offset(query.offset).limit(query.limit)
    results = (await session.scalars(page)).all()
    total = await session.scalar(select(func.count()).select_from(rows.subquery()))
    return {"results": results, "total": total, "offset": query.offset, "limit": query.limit}


async def find_row[Row](session: AsyncSession, model: type[Row], dms: DmsRequest) -> Row:
    """The row a request names, or a 404 when the member's workspace has none."""
    rows = await find_rows(session, model, dms)
    if not rows:
        raise Refusal(404, "Not Found")
    return rows[0]


async def find_rows[Row](session: AsyncSession, model: type[Row], dms: DmsRequest) -> list[Row]:
    """Every row a request names: a member may delete several at once."""
    named = in_workspace(model, dms).where(getattr(model, dms.page.table.id).in_(dms.ids))
    try:
        return list(await session.scalars(named))
    except StatementError as error:
        if isinstance(error, DBAPIError) and getattr(error.orig, "sqlstate", None) not in UNREADABLE:
            raise
        await session.rollback()
        return []


def track(dms: Dms, model: type, page: Page) -> None:
    """Reports each row a session creates, saves or deletes, once its transaction is committed.

    SQLAlchemy shows no row to a session that runs `update()` or `delete()`: call `dms.changed` for those.
    """
    table = page.table
    names = [table.id, *table.columns]

    def values(row: Any) -> dict:
        return {name: getattr(row, name) for name in names}

    def before(row: Any) -> dict:
        history = {name: inspect(row).attrs[name].history.deleted for name in names}
        return {name: old[0] if (old := history[name]) else getattr(row, name) for name in names}

    @event.listens_for(Session, "before_flush")
    def hold(session: Session, *_: Any) -> None:
        request = current.get()
        written = [row for row in (*session.new, *session.dirty, *session.deleted) if isinstance(row, model)]
        if request and not table.shared and any(getattr(row, WORKSPACE) != request.workspace for row in written):
            raise Refusal(404, "Not Found")

    @event.listens_for(Session, "after_flush")
    def collect(session: Session, *_: Any) -> None:
        inside = session.get_nested_transaction() or session.get_transaction()
        held = session.info.setdefault("dms_changes", [])
        for action, rows in (("create", session.new), ("update", session.dirty), ("delete", session.deleted)):
            for row in rows:
                if not isinstance(row, model) or (action == "update" and not session.is_modified(row)):
                    continue
                change = {
                    "before": None if action == "create" else before(row),
                    "after": None if action == "delete" else values(row),
                }
                held.append((inside, page, action, str(getattr(row, table.id)), getattr(row, WORKSPACE), change))

    @event.listens_for(Session, "after_commit")
    def report(session: Session) -> None:
        held = session.info.get("dms_changes", [])
        mine = [entry for entry in held if entry[1] is page]
        session.info["dms_changes"] = [entry for entry in held if entry[1] is not page]
        for _, _, action, row_id, workspace, change in mine:
            dms.changed(page, action, row_id, workspace, **change)

    @event.listens_for(Session, "after_soft_rollback")
    def forget(session: Session, undone: Any) -> None:
        def is_kept(transaction: Any) -> bool:
            while transaction is not None and transaction is not undone:
                transaction = transaction.parent
            return transaction is None

        session.info["dms_changes"] = [entry for entry in session.info.get("dms_changes", []) if is_kept(entry[0])]
