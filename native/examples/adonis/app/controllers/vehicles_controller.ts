import type { HttpContext } from "@adonisjs/core/http";
import { findRow, findRows, listRows } from "@antelopejs/host-adonis/lucid";
import Vehicle from "../models/vehicle.js";

export default class VehiclesController {
  list({ dms }: HttpContext) {
    return listRows(Vehicle.query(), dms);
  }

  get({ dms }: HttpContext) {
    return findRow(Vehicle.query(), dms);
  }

  create({ dms }: HttpContext) {
    return Vehicle.create({ ...dms.values, workspaceId: dms.workspace.id });
  }

  async update({ dms }: HttpContext) {
    const vehicle = await findRow(Vehicle.query(), dms);
    return vehicle.merge(dms.values).save();
  }

  async delete({ dms }: HttpContext) {
    const vehicles = await findRows(Vehicle.query(), dms);
    for (const vehicle of vehicles) await vehicle.delete();
    return { deleted: vehicles.length };
  }
}
