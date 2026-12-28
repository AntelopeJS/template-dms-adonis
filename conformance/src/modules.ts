import path from "node:path";
import type { ModuleEntries } from "@antelopejs/host";
import { z } from "zod";

const Environment = z.object({
  DMS_API_BASE_URL: z.string().min(1),
  DMS_CLIENT_BASE_URL: z.string().min(1),
  DMS_JWT_SECRET: z.string().min(1),
  DMS_HTML_RENDER_SECRET: z.string().min(1),
  DMS_BOOTSTRAP_SECRET: z.string().min(1),
  MONGODB_URL: z.string().min(1),
  MONGODB_DATABASE: z.string().min(1),
  STRIPE_SECRET_KEY: z.string().min(1),
  STRIPE_PUBLISHABLE_KEY: z.string().min(1),
  STRIPE_WEBHOOK_SECRET: z.string().min(1),
  /** The local server that receives the mail. */
  SMTP_PORT: z.coerce.number(),
  /** The folder of the texts the translations module writes. */
  CONFORMANCE_TRANSLATIONS: z.string().min(1),
  /** The folder of the uploaded files. */
  FILE_STORAGE_PATH: z.string().min(1),
  /** Where a browser uploads and reads them: the host, or the dashboard that passes them on. */
  CONFORMANCE_FILES_URL: z.string().min(1),
});

/** The modules every host runs, with the same configuration: the DMS and every module published for it, what they store in, and the pages of this package. Without `pages`, the application brings its own, which AI may read too. `applicationUrl` is where that application answers when the DMS runs beside it. */
export function conformanceModules({
  pages = true,
  applicationUrl,
}: { pages?: boolean; applicationUrl?: string } = {}): ModuleEntries {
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
        ...(!pages && { ai: { analyst: "data" } }),
        ...(applicationUrl && { mcp: { backendUrl: applicationUrl } }),
      },
    },
    "@antelopejs/dms-api": {},
    "@antelopejs/dms-automation": {},
    "@antelopejs/dms-database": {},
    "@antelopejs/dms-lang": {
      config: {
        editable: true,
        workspacesDir: env.CONFORMANCE_TRANSLATIONS,
      },
    },
    "@antelopejs/dms-mailing": {},
    "@antelopejs/dms-marketing": {},
    "@antelopejs/dms-media": {},
    "@antelopejs/dms-saas": {
      config: {
        registration: { paymentMethod: "none" },
        stripe: {
          secretKey: env.STRIPE_SECRET_KEY,
          publishableKey: env.STRIPE_PUBLISHABLE_KEY,
          webhookSecret: env.STRIPE_WEBHOOK_SECRET,
        },
      },
    },
    "dms-conformance": {
      path: path.join(__dirname, ".."),
      config: { pages },
    },
    "@antelopejs/mongodb": {
      config: { url: env.MONGODB_URL, database: env.MONGODB_DATABASE },
    },
    "@antelopejs/event-store-database": {},
    "@antelopejs/auth-jwt": { config: { secret: env.DMS_JWT_SECRET } },
    "@antelopejs/file-storage-local": {
      config: {
        storagePath: env.FILE_STORAGE_PATH,
        baseUrl: env.CONFORMANCE_FILES_URL,
      },
    },
    "@antelopejs/nodemailer": {
      config: { host: "127.0.0.1", port: env.SMTP_PORT, secure: false },
    },
  };
}
