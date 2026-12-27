import { createServer } from "node:http";
import path from "node:path";
import { format } from "node:util";
import { conformanceModules } from "dms-conformance/modules";
import { startModules } from "module-host";

/** The DMS on its own, beside an application written in another language. */
async function main(): Promise<void> {
  const {
    DMS_PORT,
    DMS_APP_KEY = "",
    DMS_APP_URL = "",
    DMS_CLIENT_BASE_URL = "",
  } = process.env;
  const dms = await startModules({
    modules: {
      ...conformanceModules({ pages: false, applicationUrl: DMS_APP_URL }),
      "dms-native": {
        path: path.join(__dirname, "../../.."),
        config: { apps: { fleet: { key: DMS_APP_KEY, url: DMS_APP_URL } } },
      },
    },
    cors: { allowedOrigins: [DMS_CLIENT_BASE_URL] },
    runtime: {
      dev: false,
      env: "production",
      projectPath: path.dirname(
        require.resolve("dms-conformance/package.json"),
      ),
    },
    log: ({ levelId, channel, args }) => {
      if (levelId >= 30) console.error(channel, format(...args));
    },
  });
  const server = createServer((request, response) => {
    void dms.serve(request, response);
  });
  process.once("SIGTERM", () => {
    void dms.stop().then(() => server.close());
  });
  server.listen(Number(DMS_PORT), "127.0.0.1");
}

void main();
