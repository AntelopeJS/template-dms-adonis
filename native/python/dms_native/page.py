"""A page of the dashboard over a table of the application. The JSON is the one of `src/page.ts`."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

type Action = Literal["list", "get", "create", "update", "delete"]

ADDRESSES: dict[Action, tuple[str, str]] = {
    "list": ("GET", "list"),
    "get": ("GET", "get"),
    "create": ("POST", "new"),
    "update": ("PUT", "edit"),
    "delete": ("DELETE", "delete"),
}


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class ColumnBase(Strict):
    label: str
    required: bool = False
    sort: bool = False
    filter: bool = False


class Text(ColumnBase):
    type: Literal["text"] = "text"
    search: bool = False
    max: int | None = None


class Number(ColumnBase):
    type: Literal["number"] = "number"
    integer: bool = False
    min: float | None = None
    max: float | None = None


class ChoiceItem(Strict):
    value: str
    label: str
    icon: str | None = None


class Choice(ColumnBase):
    type: Literal["choice"] = "choice"
    choices: list[ChoiceItem]


type Column = Annotated[Text | Number | Choice, Field(discriminator="type")]


class Table(Strict):
    url: str
    columns: dict[str, Column]
    title: str
    id: str = "id"
    history: list[str] = []
    shared: bool = False
    export: bool = False
    searchPlaceholder: str | None = None
    pageSize: int = 10


class Section(Strict):
    name: str
    description: str | None = None
    icon: str | None = None
    order: int | None = None


class Page(Section):
    id: str
    section: Section
    table: Table

    def wire(self) -> dict:
        return self.model_dump(exclude_none=True)


def offered_actions(page: Page, routes: list[tuple[str, str, Page | None, Action | None]]) -> list[Action]:
    """The actions the routes of a table offer. Raises when a route under its address is checked by nobody."""
    url = page.table.url
    offered: set[Action] = set()
    for method, path, checked, action in routes:
        if path != url and not path.startswith(f"{url}/"):
            continue
        if checked is not page or action is None:
            raise RuntimeError(f"{method} {path} is open to everyone: check an action of {page.id} on it")
        if (method, path) == (ADDRESSES[action][0], f"{url}/{ADDRESSES[action][1]}"):
            offered.add(action)
        elif path in {f"{url}/{last}" for _, last in ADDRESSES.values()}:
            raise RuntimeError(f'{method} {path} checks "{action}" of {page.id}')
    for needed in ("list", "get"):
        if needed not in offered:
            raise RuntimeError(f"{page.id} has no route {ADDRESSES[needed][0]} {url}/{ADDRESSES[needed][1]}")
    return [action for action in ADDRESSES if action in offered]
