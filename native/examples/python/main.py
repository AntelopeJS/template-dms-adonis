"""A page written with FastAPI and SQLAlchemy, shown by the DMS that runs beside the application."""

import os
from contextlib import asynccontextmanager
from typing import Annotated
from uuid import uuid4

from fastapi import Depends, FastAPI, Header, HTTPException
from sqlalchemy import Uuid, func, select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from dms_native import Choice, ChoiceItem, Dms, DmsRequest, Number, Page, Section, Table, Text
from dms_native.fastapi import can, dms_pages, serve_dms
from dms_native.sqlalchemy import find_row, find_rows, list_rows, track

dms = Dms(os.environ["DMS_URL"], app="fleet", key=os.environ["DMS_APP_KEY"])
engine = create_async_engine(os.environ["DATABASE_URL"].replace("postgres://", "postgresql+psycopg://"))
sessions = async_sessionmaker(engine, expire_on_commit=False)

vehicles = Page(
    id="fleet.vehicles",
    name="Vehicles",
    description="Every vehicle, its mileage and whether it can leave.",
    icon="i-ph-truck",
    order=1,
    section=Section(name="Fleet", icon="i-ph-truck", order=1),
    table=Table(
        url="/api/fleet/vehicles",
        title="name",
        searchPlaceholder="Search a vehicle or a plate",
        export=True,
        history=["name", "plate", "kilometres", "status"],
        columns={
            "name": Text(label="Vehicle", max=60, required=True, search=True, sort=True),
            "plate": Text(label="Plate", max=12, required=True, search=True),
            "kilometres": Number(label="Kilometres", integer=True, min=0, max=9_999_999, required=True, sort=True),
            "status": Choice(
                label="Status",
                required=True,
                sort=True,
                filter=True,
                choices=[
                    ChoiceItem(value="available", label="Available", icon="i-ph-check-circle"),
                    ChoiceItem(value="workshop", label="In the workshop", icon="i-ph-wrench"),
                ],
            ),
        },
    ),
)


class Base(DeclarativeBase):
    pass


class Vehicle(Base):
    __tablename__ = "vehicles"

    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    workspace_id: Mapped[str]
    name: Mapped[str]
    plate: Mapped[str]
    kilometres: Mapped[int]
    status: Mapped[str]


track(dms, Vehicle, vehicles)


async def open_session():
    async with sessions() as session:
        yield session


Db = Annotated[AsyncSession, Depends(open_session)]


@asynccontextmanager
async def lifespan(app: FastAPI):
    async with dms_pages(app, dms, [vehicles]):
        yield
    await engine.dispose()


app = FastAPI(lifespan=lifespan)


@app.get("/api/fleet/vehicles/list")
async def list_vehicles(request: Annotated[DmsRequest, can(dms, vehicles, "list")], db: Db):
    return await list_rows(db, Vehicle, request)


@app.get("/api/fleet/vehicles/get")
async def get_vehicle(request: Annotated[DmsRequest, can(dms, vehicles, "get")], db: Db):
    return await find_row(db, Vehicle, request)


@app.post("/api/fleet/vehicles/new")
async def create_vehicle(request: Annotated[DmsRequest, can(dms, vehicles, "create")], db: Db):
    vehicle = Vehicle(**request.values, workspace_id=request.workspace)
    db.add(vehicle)
    await db.commit()
    return vehicle


@app.put("/api/fleet/vehicles/edit")
async def update_vehicle(request: Annotated[DmsRequest, can(dms, vehicles, "update")], db: Db):
    vehicle = await find_row(db, Vehicle, request)
    for name, value in request.values.items():
        setattr(vehicle, name, value)
    await db.commit()
    return vehicle


@app.delete("/api/fleet/vehicles/delete")
async def delete_vehicles(request: Annotated[DmsRequest, can(dms, vehicles, "delete")], db: Db):
    rows = await find_rows(db, Vehicle, request)
    for vehicle in rows:
        await db.delete(vehicle)
    await db.commit()
    return {"deleted": len(rows)}


@app.get("/own/ready")
async def ready():
    return {"ready": True}


@app.get("/own/listed")
async def listed(db: Db, authorization: Annotated[str, Header()] = ""):
    """The list of the page written by hand, behind a session kept in the application's database."""
    token = authorization.removeprefix("Bearer ")
    workspace = await db.scalar(text("SELECT workspace_id FROM app_sessions WHERE token = :token"), {"token": token})
    if workspace is None:
        raise HTTPException(401)
    rows = select(Vehicle).where(Vehicle.workspace_id == workspace)
    total = await db.scalar(select(func.count()).select_from(rows.subquery()))
    return {"results": (await db.scalars(rows.order_by(Vehicle.name).limit(10))).all(), "total": total}


@app.post("/own/service/{vehicle_id}")
async def service(vehicle_id: str, db: Db):
    """What the suite asks of the application itself: a write made outside a route of the page."""
    vehicle = await db.get_one(Vehicle, vehicle_id)
    vehicle.status = "workshop"
    await db.commit()


@app.post("/own/undone/{vehicle_id}")
async def undone(vehicle_id: str, db: Db):
    vehicle = await db.get_one(Vehicle, vehicle_id)
    vehicle.status = "workshop"
    await db.flush()
    await db.rollback()


serve_dms(app, dms)
