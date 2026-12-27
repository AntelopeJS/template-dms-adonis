import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, describe, it, type TestContext } from "node:test";
import { type Browser, chromium, type Page } from "playwright-core";
import type { DEMO_ACCOUNTS } from "../page/seed";
import { PAGE_SLUG } from "./dashboard";
import { NATIVE_HOSTS, type RunningHost, startHost } from "./host";
import { Visitor } from "./visitor";

const executablePath = process.env.CONFORMANCE_BROWSER;
/** Where to keep a picture of each step. None is taken when it is not set. */
const PICTURES = process.env.CONFORMANCE_PICTURES;
const HISTORY_SLUG = "/settings/workspace/audit";
const KILOMETRES = "172500";

const digits = async (page: Page) =>
  (await page.locator("tbody").innerText()).replaceAll(/\D/g, "");

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

/** The menu of a table gives its entries no role. */
const menuEntry = (page: Page, name: string) =>
  page.getByText(name, { exact: true });

void describe("a page written in each framework, in a browser", () => {
  let browser: Browser;
  before(async () => {
    browser = await chromium.launch({ executablePath });
  });
  after(() => browser.close());

  for (const name of NATIVE_HOSTS)
    void describe(name, () => {
      let host: RunningHost;
      let origin: string;
      before(async () => {
        host = await startHost(name);
        origin = await host.openDashboard();
      });
      after(() => host.stop());

      const visit = async (
        test: TestContext,
        who: keyof typeof DEMO_ACCOUNTS,
      ) => {
        const context = await browser.newContext({
          viewport: { width: 1280, height: 720 },
          deviceScaleFactor: 1.5,
        });
        test.after(() => context.close());
        const { password } = host.dashboard;
        return Visitor.signIn(context, origin, who, password);
      };
      const picture = async (page: Page, step: string) => {
        if (PICTURES)
          await page.screenshot({ path: `${PICTURES}/${name}-${step}.png` });
      };

      void it("shows an edit to a member who already looks at the table", async (test) => {
        const viewer = await visit(test, "viewer");
        const seen = await viewer.open(PAGE_SLUG);
        assert.deepEqual(seen.errors, []);
        assert.equal(await button(viewer.page, "Edit").count(), 0);
        const { page } = await visit(test, "editor").then(async (editor) => {
          assert.deepEqual((await editor.open(PAGE_SLUG)).errors, []);
          return editor;
        });
        await picture(page, "table");
        await button(page, "Edit").first().click();
        const field = page.getByRole("spinbutton", { name: "Kilometres" });
        await field.fill(KILOMETRES);
        await picture(page, "form");
        await page.keyboard.press("Tab");
        await button(page, "Save changes").click();
        await page.getByRole("dialog").waitFor({ state: "hidden" });
        assert.match(await digits(page), new RegExp(KILOMETRES));
        await viewer.page
          .locator("tbody", { hasText: /172[\s,. ]?500/ })
          .waitFor({ timeout: 5000 });
      });

      void it("keeps the edit in the history the owner reads", async (test) => {
        const owner = await visit(test, "owner");
        const { text } = await owner.open(HISTORY_SLUG);
        await picture(owner.page, "history");
        assert.match(text, /Eddy Editor/);
        assert.match(text, /Vehicles/);
      });

      void it("searches as the member types", async (test) => {
        const { page } = await visit(test, "viewer").then(async (viewer) => {
          await viewer.open(PAGE_SLUG);
          return viewer;
        });
        await button(page, "Open search").click();
        await page.getByPlaceholder("Search a vehicle or a plate").fill("van");
        await page
          .locator("tbody", { hasText: "Truck 3" })
          .waitFor({ state: "hidden" });
        assert.equal(await page.locator("tbody tr").count(), 2);
      });

      void it("downloads the table for the owner, and offers it to nobody else", async (test) => {
        const { page } = await visit(test, "owner").then(async (owner) => {
          await owner.open(PAGE_SLUG);
          return owner;
        });
        await button(page, "Table options").first().click();
        await menuEntry(page, "Export data").waitFor();
        await picture(page, "export");
        const arrives = page.waitForEvent("download");
        await menuEntry(page, "Export data").click();
        const file = await readFile(await (await arrives).path(), "utf8");
        assert.match(file, /name,plate,kilometres,status/);
        assert.equal(file.trim().split("\n").length, 4);
        const { page: other } = await visit(test, "editor").then(
          async (editor) => {
            await editor.open(PAGE_SLUG);
            return editor;
          },
        );
        await button(other, "Table options").first().click();
        await menuEntry(other, "Density").waitFor();
        assert.equal(await menuEntry(other, "Export data").count(), 0);
      });

      void it("gives an outsider neither the menu entry nor the table", async (test) => {
        const outsider = await visit(test, "outsider");
        await outsider.open(PAGE_SLUG);
        const { page } = outsider;
        const link = page.getByRole("link", { name: "Vehicles" });
        assert.deepEqual(
          [await page.locator("tbody tr").count(), await link.count()],
          [0, 0],
        );
      });
    });
});
