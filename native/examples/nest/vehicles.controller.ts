import { Controller, Delete, Get, Post, Put } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import type { DmsRequest } from "@antelopejs/host/pages";
import { Can, Dms } from "dms-native/nest";
import { findRow, findRows, listRows } from "dms-native/typeorm";
import { Repository } from "typeorm";
import { Vehicle } from "./vehicle.entity";
import { vehicles } from "./vehicles.page";

@Controller("api/fleet/vehicles")
export class VehiclesController {
  constructor(
    @InjectRepository(Vehicle) private readonly rows: Repository<Vehicle>,
  ) {}

  @Get("list")
  @Can(vehicles, "list")
  list(@Dms() dms: DmsRequest) {
    return listRows(this.rows, dms);
  }

  @Get("get")
  @Can(vehicles, "get")
  get(@Dms() dms: DmsRequest) {
    return findRow(this.rows, dms);
  }

  @Post("new")
  @Can(vehicles, "create")
  create(@Dms() { values, workspace }: DmsRequest) {
    return this.rows.save({ ...values, workspaceId: workspace.id });
  }

  @Put("edit")
  @Can(vehicles, "update")
  async update(@Dms() dms: DmsRequest) {
    const vehicle = await findRow(this.rows, dms);
    return this.rows.save(this.rows.merge(vehicle, dms.values));
  }

  @Delete("delete")
  @Can(vehicles, "delete")
  async delete(@Dms() dms: DmsRequest) {
    const removed = await this.rows.remove(await findRows(this.rows, dms));
    return { deleted: removed.length };
  }
}
