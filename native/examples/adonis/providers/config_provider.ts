import type { ApplicationService } from "@adonisjs/core/types";
import { conformanceModules } from "dms-conformance/modules";
import database from "../config/database.js";

/** The files `config/database.ts` and `config/dms.ts` of an application of its own. The example runs in the template's, whose modules it replaces. */
export default class ConfigProvider {
  constructor(protected app: ApplicationService) {}

  register() {
    this.app.config.set("database", database);
    this.app.config.set("dms", {
      modules: conformanceModules({ pages: false }),
      cors: { allowedOrigins: [process.env.DMS_CLIENT_BASE_URL] },
    });
  }
}
