import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import type { Check } from "../checks";
import type { Dashboard } from "../dashboard";

const API = "/api/marketing";
const SITE = "https://shop.test";
const BROWSER =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
/** What `navigator.sendBeacon` sends a text as. */
const BEACON_TYPE = "text/plain;charset=UTF-8";
const POLLS = 25;

const Website = z.object({ _id: z.string() });
const Overview = z.object({ totals: z.object({ pageviews: z.number() }) });

/** Visits are written in batches, so the count follows a moment later. */
async function pageviews(dashboard: Dashboard, id: string): Promise<number> {
  for (let poll = 0; poll < POLLS; poll += 1) {
    const path = `${API}/stats/overview?website=${id}`;
    const { body } = await dashboard.as("owner", path);
    const { pageviews: count } = Overview.parse(body).totals;
    if (count > 0) return count;
    await sleep(200);
  }
  return 0;
}

export const MARKETING_CHECKS: Check[] = [
  {
    name: "marketing: counts a visit the tracker reports from the site, and refuses one from another",
    async run(dashboard) {
      const website = { name: "Shop", domain: "shop.test" };
      const create = { method: "POST", body: website };
      const refused = await dashboard.as("viewer", `${API}/websites`, create);
      assert.equal(refused.status, 403);
      const created = await dashboard.as("owner", `${API}/websites`, create);
      const { _id: id } = Website.parse(created.body);
      const visit = async (origin: string) => {
        const { status } = await dashboard.send(`${API}/collect`, {
          method: "POST",
          headers: {
            "content-type": BEACON_TYPE,
            "user-agent": BROWSER,
            origin,
          },
          body: JSON.stringify({
            website: id,
            events: [{ kind: "pageview", url: `${SITE}/` }],
          }),
        });
        return status;
      };
      assert.equal(await visit("https://elsewhere.test"), 403);
      assert.equal(await visit(SITE), 200);
      assert.equal(await pageviews(dashboard, id), 1);
    },
  },
  {
    name: "marketing: serves the tracker as a script to any page",
    async run(dashboard) {
      const tracker = await dashboard.send(`${API}/tracker.js`);
      assert.equal(tracker.status, 200);
      const type = tracker.headers.get("content-type");
      assert.equal(type, "application/javascript; charset=utf-8");
      assert.match(await tracker.text(), /dmsMarketing/);
    },
  },
];
