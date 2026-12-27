import { Controller, Get } from "@antelopejs/interface-api";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { UserModel } from "@antelopejs/interface-dms/auth/db";

/** What the dashboard asks before anyone signs in. */
export class PlatformRoutes extends Controller("/api") {
  @Get("/system-state")
  systemState() {
    return { has_onboarded: true, meta: { title: "", description: "" } };
  }

  @Get("/onboarding/informations")
  async onboarding() {
    const users = await GetModel(UserModel).table.slice(0, 1).run();
    return { has_onboarded: users.length > 0 };
  }
}
