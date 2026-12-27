import assert from "node:assert/strict";
import { after, before, describe, it, type TestContext } from "node:test";
import { type Browser, chromium, type Page } from "playwright-core";
import type { DEMO_ACCOUNTS } from "../page/seed";
import { PAGE_SLUG } from "./dashboard";
import { showEveryRoute } from "./every-route";
import {
  FRAMEWORKS,
  type HostName,
  HOSTS,
  type RunningHost,
  startHost,
} from "./host";
import { Visitor } from "./visitor";

/** The browser to drive. Playwright's own is used when it is not set. */
const executablePath = process.env.CONFORMANCE_BROWSER;
const KILOMETRES = "172500";

interface Site {
  host: RunningHost;
  origin: string;
}

/**
 * These pages show what a server measured of itself: its requests, its slowest
 * routes, its row counts, and its tables in the order they registered. Their
 * text is left out of the comparison; what they call and the errors they report
 * are not.
 */
const MEASUREMENTS = new Set([
  "/modules/api/logs",
  "/modules/api/overview",
  "/modules/api/routes",
  "/modules/database/overview",
  "/modules/database/schemas",
]);

const editButtons = (page: Page) =>
  page.getByRole("button", { name: "Edit", exact: true });

const sites = new Map<HostName, Site>();
let browser: Browser;

function siteOf(name: HostName): Site {
  const site = sites.get(name);
  if (!site) throw new Error(`${name} is not running`);
  return site;
}

/** Signs a member in, in a window that closes with the test. */
async function visit(
  test: TestContext,
  name: HostName,
  who: keyof typeof DEMO_ACCOUNTS,
): Promise<Visitor> {
  const { host, origin } = siteOf(name);
  const context = await browser.newContext();
  test.after(() => context.close());
  return Visitor.signIn(context, origin, who, host.dashboard.password);
}

void describe("the dashboard in a browser", () => {
  before(async () => {
    browser = await chromium.launch({ executablePath });
    for (const name of HOSTS) {
      const host = await startHost(name);
      await showEveryRoute(host.dashboard);
      sites.set(name, { host, origin: await host.openDashboard() });
    }
  });
  after(async () => {
    await browser.close();
    await Promise.all([...sites.values()].map(({ host }) => host.stop()));
  });

  void it("shows the owner every page the same on every host", async (test) => {
    const antelope = await visit(test, "antelope", "owner");
    const owners = await Promise.all(
      FRAMEWORKS.map((name) => visit(test, name, "owner")),
    );
    const [menu, ...others] = await Promise.all(
      HOSTS.map((name) => siteOf(name).host.dashboard.siteLayout("owner")),
    );
    assert.ok(menu);
    for (const other of others) assert.deepEqual(other, menu);
    for (const slug of Object.keys(menu.siteLayout.pages))
      await test.test(slug, async (page) => {
        const open = async (owner: Visitor) => {
          const view = await owner.open(slug);
          return MEASUREMENTS.has(slug) ? { ...view, text: "" } : view;
        };
        const expected = await open(antelope);
        for (const error of expected.errors)
          page.diagnostic(`on AntelopeJS: ${error}`);
        for (const [index, owner] of owners.entries())
          assert.deepEqual(await open(owner), expected, FRAMEWORKS[index]);
      });
  });

  for (const name of HOSTS) {
    void it(`${name} saves what an editor changes in the form`, async (test) => {
      const editor = await visit(test, name, "editor");
      const { page } = editor;
      await editor.open(PAGE_SLUG);
      await editButtons(page).first().click();
      await page
        .getByRole("spinbutton", { name: "Kilometres" })
        .fill(KILOMETRES);
      await page.keyboard.press("Tab");
      await page.getByRole("button", { name: "Save changes" }).click();
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      const { text } = await editor.open(PAGE_SLUG);
      assert.match(text.replaceAll(/\D/g, ""), new RegExp(KILOMETRES));
    });

    void it(`${name} shows a viewer the table without its edit button, and an outsider no table`, async (test) => {
      const viewer = await visit(test, name, "viewer");
      await viewer.open(PAGE_SLUG);
      const outsider = await visit(test, name, "outsider");
      await outsider.open(PAGE_SLUG);
      const seen = [viewer, outsider].map(async ({ page }) => ({
        rows: await page.locator("tbody tr").count(),
        edits: await editButtons(page).count(),
        links: await page.getByRole("link", { name: "Vehicles" }).count(),
      }));
      assert.deepEqual(await Promise.all(seen), [
        { rows: 3, edits: 0, links: 1 },
        { rows: 0, edits: 0, links: 0 },
      ]);
    });

    void it(`${name} refuses a dashboard of another protocol major, with both versions on the screen`, async (test) => {
      const { host } = siteOf(name);
      const page = await browser.newPage();
      test.after(() => page.close());
      await page.goto(await host.openDashboard("2.0"));
      const refusal = page.locator("[data-protocol-refused]");
      assert.match(await refusal.innerText(), /protocol 2\.0 .* speaks 1\.0/s);
    });
  }
});
