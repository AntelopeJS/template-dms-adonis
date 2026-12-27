import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { type Browser, chromium, type Page } from "playwright-core";
import type { DEMO_ACCOUNTS } from "../page/seed";
import { PAGE_SLUG } from "./dashboard";
import { type HostName, HOSTS, type RunningHost, startHost } from "./host";
import { Visitor } from "./visitor";

/** The browser to drive. Playwright's own is used when it is not set. */
const executablePath = process.env.CONFORMANCE_BROWSER;
const KILOMETRES = "172500";

interface Site {
  host: RunningHost;
  origin: string;
}

const editButtons = (page: Page) =>
  page.getByRole("button", { name: "Edit", exact: true });

const sites = new Map<HostName, Site>();
let browser: Browser;

function siteOf(name: HostName): Site {
  const site = sites.get(name);
  if (!site) throw new Error(`${name} is not running`);
  return site;
}

async function visit(
  name: HostName,
  who: keyof typeof DEMO_ACCOUNTS,
): Promise<Visitor> {
  const { host, origin } = siteOf(name);
  const context = await browser.newContext();
  return Visitor.signIn(context, origin, who, host.dashboard.password);
}

void describe("the dashboard in a browser", () => {
  before(async () => {
    browser = await chromium.launch({ executablePath });
    for (const name of HOSTS) {
      const host = await startHost(name);
      sites.set(name, { host, origin: await host.openDashboard() });
    }
  });
  after(async () => {
    await browser.close();
    await Promise.all([...sites.values()].map(({ host }) => host.stop()));
  });

  void it("shows the owner every page the same on both hosts", async (test) => {
    const antelope = await visit("antelope", "owner");
    const adonis = await visit("adonis", "owner");
    const [menu, ...others] = await Promise.all(
      HOSTS.map((name) => siteOf(name).host.dashboard.siteLayout("owner")),
    );
    assert.ok(menu);
    for (const other of others) assert.deepEqual(other, menu);
    for (const slug of Object.keys(menu.siteLayout.pages))
      await test.test(slug, async (page) => {
        const expected = await antelope.open(slug);
        for (const error of expected.errors)
          page.diagnostic(`on both hosts: ${error}`);
        assert.deepEqual(await adonis.open(slug), expected);
      });
  });

  for (const name of HOSTS) {
    void it(`${name} saves what an editor changes in the form`, async () => {
      const editor = await visit(name, "editor");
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

    void it(`${name} shows a viewer the table without its edit button, and an outsider no table`, async () => {
      const viewer = await visit(name, "viewer");
      await viewer.open(PAGE_SLUG);
      const outsider = await visit(name, "outsider");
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

    void it(`${name} refuses a dashboard of another protocol major, with both versions on the screen`, async () => {
      const { host } = siteOf(name);
      const page = await browser.newPage();
      await page.goto(await host.openDashboard("2.0"));
      const refusal = page.locator("[data-protocol-refused]");
      assert.match(await refusal.innerText(), /protocol 2\.0 .* speaks 1\.0/s);
    });
  }
});
