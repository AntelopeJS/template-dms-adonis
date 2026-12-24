import path from "node:path";
import { createRuntime } from "@antelopejs/core";
import { readEnvironment } from "./environment";

const PACKAGE_ROOT = path.join(__dirname, "../..");

/** The stock host: the published DMS on the AntelopeJS runtime, and the page module. */
async function main(): Promise<void> {
  const env = readEnvironment();
  const runtime = createRuntime({
    projectFolder: PACKAGE_ROOT,
    dev: false,
    modules: {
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
      "dms-protocol-trial": { path: PACKAGE_ROOT },
      "@antelopejs/api": {
        config: {
          publicBaseUrl: env.DMS_API_BASE_URL,
          servers: [
            { protocol: "http", host: "127.0.0.1", port: env.DMS_API_PORT },
          ],
          cors: { allowedOrigins: [env.DMS_CLIENT_BASE_URL] },
        },
      },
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
    },
    logging: { channelFilter: { "*": "warn" } },
  });
  await runtime.start();
  console.log(`antelope host listening on ${env.DMS_API_PORT}`);
}

void main();
