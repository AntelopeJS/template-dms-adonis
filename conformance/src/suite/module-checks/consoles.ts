import assert from "node:assert/strict";
import { z } from "zod";
import type { Check } from "../checks";

const TRANSLATIONS = "/api/lang/translations";
const ROWS =
  "/api/database/browse/list?filter_schema=fleet&filter_table=vehicles";
const LOGS = "/api/monitoring/logs";

const Rows = z.object({ results: z.array(z.object({ plate: z.string() })) });
const Logs = z.object({
  results: z.array(
    z.object({
      path: z.string(),
      status: z.string(),
      message: z.string().nullable(),
    }),
  ),
});

/** The modules that show the server itself: its texts, its tables and its requests. */
export const CONSOLE_CHECKS: Check[] = [
  {
    name: "lang: serves the texts the owner writes to a page of any origin",
    async run(dashboard) {
      const workspace = { id: "site", locale: { code: "fr-FR" } };
      const create = { method: "POST", body: workspace };
      const path = `${TRANSLATIONS}/workspace`;
      assert.equal((await dashboard.as("viewer", path, create)).status, 403);
      assert.equal((await dashboard.as("owner", path, create)).status, 200);
      const text = {
        workspace: "site",
        path: "home.title",
        values: { "fr-FR": "Été" },
      };
      const write = { method: "POST", body: text };
      await dashboard.as("owner", `${TRANSLATIONS}/key`, write);

      const origin = "https://site.test";
      const preflight = await dashboard.send("/i18n/site/fr-FR.json", {
        method: "OPTIONS",
        headers: { origin, "access-control-request-method": "GET" },
      });
      const served = await dashboard.send("/i18n/site/fr-FR.json", {
        headers: { origin },
      });
      for (const { headers } of [preflight, served])
        assert.equal(headers.get("access-control-allow-origin"), "*");
      assert.deepEqual(await served.json(), { home: { title: "Été" } });
      const known = await dashboard.send("/i18n/site/fr-FR.json", {
        headers: { "if-none-match": served.headers.get("etag") ?? "" },
      });
      assert.equal(known.status, 304);
    },
  },
  {
    name: "database: shows the rows of a table to the owner alone",
    async run(dashboard) {
      assert.equal((await dashboard.as("editor", ROWS)).status, 403);
      const { body } = await dashboard.as("owner", ROWS);
      const plates = Rows.parse(body).results.map(({ plate }) => plate);
      const { results } = await dashboard.vehicles();
      const expected = results.map(({ plate }) => plate);
      assert.deepEqual(plates.sort(), expected.sort());
    },
  },
  {
    name: "api: keeps a request that failed, with its error",
    async run(dashboard) {
      assert.equal((await dashboard.as("viewer", LOGS)).status, 403);
      await dashboard.call("/probe/thrown/error");
      const { body } = await dashboard.as("owner", `${LOGS}?limit=5`);
      const failed = Logs.parse(body).results.find(
        ({ path }) => path === "/probe/thrown/error",
      );
      assert.deepEqual(failed, {
        path: "/probe/thrown/error",
        status: "500",
        message: "it broke",
      });
    },
  },
];
