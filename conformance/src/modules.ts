import path from "node:path";
import type { ModuleEntries } from "module-host";
import { z } from "zod";

const Environment = z.object({
  DMS_API_BASE_URL: z.string().min(1),
  DMS_CLIENT_BASE_URL: z.string().min(1),
  DMS_JWT_SECRET: z.string().min(1),
  DMS_HTML_RENDER_SECRET: z.string().min(1),
  DMS_BOOTSTRAP_SECRET: z.string().min(1),
  MONGODB_URL: z.string().min(1),
  MONGODB_DATABASE: z.string().min(1),
});

/** The modules both hosts run, with the same configuration: the published DMS, what it stores in, and the pages of this package. */
export function conformanceModules(): ModuleEntries {
  const env = Environment.parse(process.env);
  return {
    "@antelopejs/dms": {
      config: {
        homepage: "/fleet/vehicles",
        apiBaseUrl: env.DMS_API_BASE_URL,
        clientBaseUrl: env.DMS_CLIENT_BASE_URL,
        auth: { jwtSecret: env.DMS_JWT_SECRET },
        htmlRender: { serviceSecret: env.DMS_HTML_RENDER_SECRET },
        frontend: { bootstrapSecret: env.DMS_BOOTSTRAP_SECRET },
      },
    },
    "dms-conformance": { path: path.join(__dirname, "..") },
    "@antelopejs/mongodb": {
      config: { url: env.MONGODB_URL, database: env.MONGODB_DATABASE },
    },
    "@antelopejs/event-store-database": {},
    "@antelopejs/auth-jwt": { config: { secret: env.DMS_JWT_SECRET } },
    "@antelopejs/file-storage-local": {
      config: {
        storagePath: ".antelope/file-storage",
        baseUrl: env.DMS_API_BASE_URL,
      },
    },
    "@antelopejs/nodemailer": { config: { ethereal: true } },
  };
}
