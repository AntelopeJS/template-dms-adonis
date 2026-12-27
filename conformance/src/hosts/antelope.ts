import path from "node:path";
import { createRuntime } from "@antelopejs/core";
import { conformanceModules } from "../modules";

/** The other host of the contract: the AntelopeJS runtime and its API server, with the same modules. */
async function main(): Promise<void> {
  const {
    DMS_API_BASE_URL: publicBaseUrl,
    DMS_CLIENT_BASE_URL: clientBaseUrl,
    PORT,
  } = process.env;
  const runtime = createRuntime({
    projectFolder: path.join(__dirname, "../.."),
    env: "production",
    modules: {
      ...conformanceModules(),
      "@antelopejs/api": {
        config: {
          publicBaseUrl,
          servers: [
            { protocol: "http", host: "127.0.0.1", port: Number(PORT) },
          ],
          cors: { allowedOrigins: [clientBaseUrl] },
        },
      },
    },
    logging: { channelFilter: { "*": "warn" } },
  });
  process.once("SIGTERM", () => void runtime.stop().then(() => process.exit()));
  await runtime.start();
}

void main();
