"""The calls of an application to the DMS that runs beside it. `native/PROTOCOL.md` describes them."""

import asyncio
import logging
import time
from collections import deque
from contextlib import suppress
from contextvars import ContextVar
from dataclasses import dataclass
from datetime import UTC, datetime
from itertools import islice
from typing import Any
from uuid import uuid4

import httpx

from .page import Action, Page
from .rows import ListQuery, Refusal

logger = logging.getLogger("dms_native")

ACCESS_KEPT_SECONDS = 10
MOST_ACCESS_KEPT = 10_000
MOST_CHANGES_WAITING = 10_000
CHANGES_PER_CALL = 100
RETRY_SECONDS = 1
# How long a DMS that restarted may miss the pages.
PAGES_AGAIN_SECONDS = 5


@dataclass(frozen=True)
class DmsRequest:
    """A request the DMS let through, as the code of the application reads it."""

    page: Page
    member: dict[str, str]
    workspace: str
    query: ListQuery
    ids: list[str]
    values: dict[str, Any]
    origin: dict[str, str]
    tab: str | None


current: ContextVar[DmsRequest | None] = ContextVar("dms_request", default=None)


class Dms:
    def __init__(self, url: str, app: str, key: str) -> None:
        self.http = httpx.AsyncClient(base_url=url, timeout=10)
        self._credential = {"x-dms-app": f"{app}:{key}"}
        self._pages: list[dict] = []
        self._access: dict[tuple[str, str], tuple[float, asyncio.Task]] = {}
        self._waiting: deque[dict] = deque(maxlen=MOST_CHANGES_WAITING)
        self._has_changes = asyncio.Event()
        self._loop: asyncio.AbstractEventLoop | None = None

    async def _call(self, method: str, path: str, body: Any) -> Any:
        answer = await self.http.request(method, f"/dms/native{path}", json=body, headers=self._credential)
        if answer.status_code == 404 and path != "/pages":
            await self._register()
            answer = await self.http.request(method, f"/dms/native{path}", json=body, headers=self._credential)
        answer.raise_for_status()
        return answer.json()

    async def _register(self) -> None:
        await self._call("PUT", "/pages", self._pages)

    async def run(self, pages: list[tuple[Page, list[Action]]]) -> None:
        """Sends the pages, then each change, and tries again while the DMS does not answer."""
        self._loop = asyncio.get_running_loop()
        self._pages = [{"page": page.wire(), "offered": offered} for page, offered in pages]
        while True:
            try:
                await self._register()
                with suppress(TimeoutError):
                    await asyncio.wait_for(self._has_changes.wait(), PAGES_AGAIN_SECONDS)
                self._has_changes.clear()
                while self._waiting:
                    await self._send(list(islice(self._waiting, CHANGES_PER_CALL)))
            except httpx.HTTPError as error:
                logger.warning("The DMS did not take the pages or the changes: %r", error)
                self._has_changes.set()
                await asyncio.sleep(RETRY_SECONDS)

    async def _send(self, batch: list[dict]) -> None:
        try:
            await self._call("POST", "/changes", batch)
        except httpx.HTTPStatusError as error:
            if error.response.status_code != 400:
                raise
            logger.error("The DMS refused %d changes, which are lost: %s", len(batch), error.response.text)
        sent = {change["key"] for change in batch}
        while self._waiting and self._waiting[0]["key"] in sent:
            self._waiting.popleft()

    async def access(self, page: Page, authorization: str | None) -> dict:
        """Who sent a request and what they may do, as the DMS said at most 10 seconds ago."""
        key = (page.id, authorization or "")
        now = time.monotonic()
        kept = self._access.get(key)
        if kept is None or kept[0] < now:
            if len(self._access) >= MOST_ACCESS_KEPT:
                self._access = {held: entry for held, entry in self._access.items() if entry[0] >= now}
            question = {"page": page.id} | ({"authorization": authorization} if authorization else {})
            task = asyncio.create_task(self._call("POST", "/access", question))
            kept = (now + ACCESS_KEPT_SECONDS, task)
            self._access[key] = kept
        try:
            answer = await asyncio.shield(kept[1])
        except httpx.HTTPError as error:
            self._access.pop(key, None)
            raise Refusal(503, {"message": "The DMS does not answer"}) from error
        if refusal := answer.get("refusal"):
            self._access.pop(key, None)
            raise Refusal(refusal["status"], refusal["body"])
        return answer

    def changed(
        self,
        page: Page,
        action: Action,
        row_id: str,
        workspace: str,
        before: dict | None = None,
        after: dict | None = None,
    ) -> None:
        """Tells the DMS that a row was written. The ORM helper calls it. Call it for a write it cannot see."""
        request = current.get()
        change = {"page": page.id, "action": action, "id": row_id, "workspace": workspace}
        change["at"] = datetime.now(UTC).isoformat()
        if before is not None:
            change["before"] = before
        if after is not None:
            change["after"] = after
        if request:
            change |= {"member": request.member, "origin": request.origin}
            if request.tab:
                change["tab"] = request.tab
        self._waiting.append({"key": str(uuid4()), "change": change})
        if self._loop:
            self._loop.call_soon_threadsafe(self._has_changes.set)
