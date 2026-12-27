"""The DMS behind the routes of a FastAPI application."""

import asyncio
import re
from contextlib import asynccontextmanager, suppress
from typing import Any

import httpx
from fastapi import Depends, FastAPI, Request
from fastapi.responses import JSONResponse, PlainTextResponse, StreamingResponse
from fastapi.routing import APIRoute
from starlette.background import BackgroundTask

from .client import Dms, DmsRequest, current
from .page import Action, Page, offered_actions
from .rows import Refusal, read_list_query, read_values

HOP_BY_HOP = {"connection", "keep-alive", "transfer-encoding", "upgrade", "host", "content-length"}
REPLACED = HOP_BY_HOP | {"x-forwarded-for"}
MISMATCH = "dms_protocol_mismatch"


class Can:
    """Dependency of a route: lets in the members who hold `action` on the page."""

    def __init__(self, dms: Dms, page: Page, action: Action) -> None:
        self.dms, self.page, self.action = dms, page, action

    async def __call__(self, request: Request) -> DmsRequest:
        headers, page = request.headers, self.page
        version = headers.get("x-dms-ui-protocol")
        if version is not None and not re.fullmatch(r"1\.[0-9]+", version):
            raise Refusal(412, {"code": MISMATCH, "server": "1.0", "dashboard": version})
        access = await self.dms.access(page, headers.get("authorization"))
        if self.action not in access["actions"]:
            raise Refusal(403, _missing(page, self.action))
        is_write = self.action in ("create", "update")
        origin = {"ip": request.client.host if request.client else ""}
        if agent := headers.get("user-agent"):
            origin["userAgent"] = agent
        opened = DmsRequest(
            page=page,
            member=access["member"],
            workspace=access["workspace"]["id"],
            query=read_list_query(page, request.query_params),
            ids=request.query_params.getlist("id"),
            values=read_values(page, await _json(request), is_new=self.action == "create") if is_write else {},
            origin=origin,
            tab=headers.get("x-realtime-session"),
        )
        current.set(opened)
        return opened


PERMISSIONS = {"list": "list", "get": "view", "create": "add", "update": "edit", "delete": "delete"}


def _missing(page: Page, action: Action) -> dict:
    permission = f"{page.id}.table.{PERMISSIONS[action]}"
    return {"message": "$dms.refusals.permissions.missing_permission", "params": {"permissionId": permission}}


async def _json(request: Request) -> Any:
    try:
        return await request.json()
    except ValueError:
        raise Refusal(400, {"message": "The body is not JSON"}) from None


def can(dms: Dms, page: Page, action: Action) -> Any:
    return Depends(Can(dms, page, action))


def _answer(status: int, body: Any) -> PlainTextResponse | JSONResponse:
    return PlainTextResponse(body, status) if isinstance(body, str) else JSONResponse(body, status)


def _routes(app: FastAPI) -> list:
    found = []
    for route in app.routes:
        if not isinstance(route, APIRoute):
            continue
        checks = [need.call for need in route.dependant.dependencies if isinstance(need.call, Can)]
        check = checks[0] if checks else None
        found += [
            (method, route.path, check.page if check else None, check.action if check else None)
            for method in route.methods
        ]
    return found


@asynccontextmanager
async def dms_pages(app: FastAPI, dms: Dms, pages: list[Page]):
    """Runs with the application. It does not start when a route of a page is open to everyone."""
    routes = _routes(app)
    work = asyncio.create_task(dms.run([(page, offered_actions(page, routes)) for page in pages]))
    try:
        yield
    finally:
        work.cancel()
        with suppress(asyncio.CancelledError):
            await work
        await dms.http.aclose()


def serve_dms(app: FastAPI, dms: Dms) -> None:
    """Answers refusals as the DMS does, and hands it every address the application has no route for."""

    @app.exception_handler(Refusal)
    async def refused(_: Request, refusal: Refusal):
        return _answer(refusal.status, refusal.body)

    @app.api_route("/{path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"], include_in_schema=False)
    async def forward(request: Request):
        target = request.url.path
        if target.startswith("/dms/native"):
            return _answer(404, "Not Found")
        headers = [(name, value) for name, value in request.headers.raw if name.decode() not in REPLACED]
        client = request.client.host if request.client else ""
        headers += [(b"host", request.headers["host"].encode()), (b"x-forwarded-for", client.encode())]
        sent = dms.http.build_request(
            request.method,
            httpx.URL(str(dms.http.base_url), raw_path=request.scope["raw_path"] + b"?" + request.scope["query_string"]),
            headers=headers,
            content=await request.body(),
            timeout=httpx.Timeout(10, read=None),
        )
        try:
            answer = await dms.http.send(sent, stream=True)
        except httpx.HTTPError:
            return _answer(503, {"message": "The DMS does not answer"})
        response = StreamingResponse(answer.aiter_raw(), answer.status_code, background=BackgroundTask(answer.aclose))
        response.raw_headers = [
            (name.lower(), value) for name, value in answer.headers.raw if name.decode().lower() not in HOP_BY_HOP - {"content-length"}
        ]
        return response
