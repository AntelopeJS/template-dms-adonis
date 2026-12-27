import type { HttpContext } from "@adonisjs/core/http";
import db from "@adonisjs/lucid/services/db";
import Vehicle from "../models/vehicle.js";

const PAGE_SIZE = 10;

/** What the suite asks of the application itself: writes made outside a route of the page, and the list without the DMS. */
export default class OwnController {
  /** The list of the page written by hand, behind a session kept in the application's database. */
  async listed({ request, response }: HttpContext) {
    const token = request.header("authorization")?.replace("Bearer ", "") ?? "";
    const session = await db
      .query<{ workspace_id: string }>()
      .from("app_sessions")
      .where({ token })
      .first();
    if (!session) return response.unauthorized();
    const rows = Vehicle.query().where("workspaceId", session.workspace_id);
    const [results, [counted]] = await Promise.all([
      rows.clone().orderBy("name").limit(PAGE_SIZE),
      rows.clone().count("* as total").pojo<{ total: string }>(),
    ]);
    return { results, total: Number(counted?.total) };
  }

  async service({ params }: HttpContext) {
    const vehicle = await Vehicle.findOrFail(params.id);
    return vehicle.merge({ status: "workshop" }).save();
  }

  async undone({ params }: HttpContext) {
    const transaction = await db.transaction();
    const vehicle = await Vehicle.findOrFail(params.id, {
      client: transaction,
    });
    await vehicle.merge({ status: "workshop" }).save();
    await transaction.rollback();
  }
}
