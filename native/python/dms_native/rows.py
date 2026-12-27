"""What a member asks of a list and writes to a row, checked against the columns of the page."""

import re
from dataclasses import dataclass, field
from typing import Any

from starlette.datastructures import QueryParams

from .page import Choice, Column, Number, Page, Text

MOST_ROWS = 200
SHORTEST_SEARCH = 2
COMPARED = {
    "text": re.compile(r"is|is_not|contains|not_contains|is_empty|is_not_empty"),
    "number": re.compile(r"is|is_not|(greater|less)_than(_or_equal_to)?|is_empty|is_not_empty"),
    "choice": re.compile(r"is|is_not|is_empty|is_not_empty"),
}


class Refusal(Exception):
    """An answer that ends a request."""

    def __init__(self, status: int, body: Any) -> None:
        super().__init__(f"Refused with {status}")
        self.status = status
        self.body = body


@dataclass(frozen=True)
class Condition:
    column: str
    mode: str
    value: str | float


@dataclass(frozen=True)
class ListQuery:
    sort: str
    descending: bool
    offset: int
    limit: int
    search: str | None = None
    searched: list[str] = field(default_factory=list)
    conditions: list[Condition] = field(default_factory=list)
    ids: list[str] = field(default_factory=list)


def _bad_request(message: str) -> Refusal:
    return Refusal(400, {"message": message})


def _whole(text: str | None, fallback: int) -> int:
    if text is None:
        return fallback
    if not re.fullmatch(r"[0-9]{1,9}", text):
        raise _bad_request(f'"{text}" is not a whole number')
    return int(text)


def _condition(name: str, column: Column, sent: str) -> Condition:
    mode, _, value = sent.partition(":")
    if not COMPARED[column.type].fullmatch(mode):
        raise _bad_request(f'"{mode}" does not compare {name}')
    if not isinstance(column, Number) or mode.endswith("_empty"):
        return Condition(name, mode, value)
    try:
        return Condition(name, mode, float(value))
    except ValueError:
        raise _bad_request(f"{name} takes a number") from None


def read_list_query(page: Page, sent: QueryParams) -> ListQuery:
    table = page.table
    sort = sent.get("sortKey") or table.title
    if sort != table.title and not (sort in table.columns and table.columns[sort].sort):
        raise _bad_request(f'"{sort}" cannot be sorted')
    search = sent.get("search", "")
    return ListQuery(
        sort=sort,
        descending=sent.get("sortDirection") == "desc",
        offset=_whole(sent.get("offset"), 0),
        limit=min(_whole(sent.get("limit"), table.pageSize), MOST_ROWS),
        search=search if len(search) >= SHORTEST_SEARCH else None,
        searched=[name for name, column in table.columns.items() if isinstance(column, Text) and column.search],
        conditions=[
            _condition(name, column, text)
            for name, column in table.columns.items()
            if column.filter
            for text in sent.getlist(f"filter_{name}")
        ],
        ids=sent.getlist("ids"),
    )


def _problem(column: Column, value: Any) -> str | None:
    if value is None:
        return "is required" if column.required else None
    if isinstance(column, Choice):
        return None if value in [choice.value for choice in column.choices] else "is not one of the choices"
    if isinstance(column, Text):
        if not isinstance(value, str):
            return "is not a text"
        if column.required and not value:
            return "is required"
        return "is too long" if column.max is not None and len(value) > column.max else None
    if isinstance(value, bool) or not isinstance(value, int | float):
        return "is not a number"
    if column.integer and value != int(value):
        return "is not a whole number"
    if column.min is not None and value < column.min:
        return "is too small"
    return "is too large" if column.max is not None and value > column.max else None


def read_values(page: Page, body: Any, *, is_new: bool) -> dict[str, Any]:
    """The columns of the page and nothing else, so a request cannot write a field the page does not show."""
    columns = page.table.columns
    if not isinstance(body, dict):
        raise _bad_request("Some values are not accepted")
    problems = {name: "is not a column" for name in body if name not in columns}
    for name, column in columns.items():
        if name not in body and not is_new:
            continue
        if problem := _problem(column, body.get(name)):
            problems[name] = problem
    if problems:
        errors = [{"field": name, "message": problem} for name, problem in problems.items()]
        raise Refusal(400, {"message": "Some values are not accepted", "errors": errors})
    return body
