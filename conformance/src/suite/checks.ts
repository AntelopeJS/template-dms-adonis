import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { DEMO_ACCOUNTS } from "../page/seed";
import {
  type Answer,
  type Dashboard,
  PAGE_SLUG,
  TABLE_API,
  type Vehicle,
  type VehicleEdit,
  type Who,
} from "./dashboard";
import type { Outside } from "./host";

export interface Check {
  name: string;
  run(dashboard: Dashboard, outside: Outside): Promise<void>;
}

const COLUMNS = ["name", "plate", "kilometres", "status"];
const HEADER = "x-dms-ui-protocol";
const { email: OWNER_EMAIL } = DEMO_ACCOUNTS.owner;

const statusOf = async (answer: Promise<Answer>) => (await answer).status;

export async function firstVehicle(dashboard: Dashboard): Promise<Vehicle> {
  const [vehicle] = (await dashboard.vehicles()).results;
  assert.ok(vehicle, "the demo has no vehicle");
  return vehicle;
}

/** Sends an edit that must be refused, and reads the table again to see that nothing was written. */
async function assertRefusedEdit(
  dashboard: Dashboard,
  who: Who,
  status: number,
  body: VehicleEdit,
  headers?: Record<string, string>,
): Promise<void> {
  const { results: before } = await dashboard.vehicles();
  const { _id } = await firstVehicle(dashboard);
  const edit = dashboard.edit(who, _id, body, headers);
  assert.equal(await statusOf(edit), status);
  assert.deepEqual((await dashboard.vehicles()).results, before);
}

/** What a server must do to be driven by the dashboard, in the order a person meets it. */
export const DASHBOARD_CHECKS: Check[] = [
  {
    name: "opens a session for the right password and answers 401 to a wrong one",
    async run(dashboard) {
      const { password } = dashboard;
      const signIn = dashboard.logIn(OWNER_EMAIL, password);
      assert.equal(await statusOf(signIn), 200);
      const wrong = await dashboard.logIn(OWNER_EMAIL, `${password}!`);
      const unknown = await dashboard.logIn("no-one@fleet.test", "whatever");
      assert.equal(wrong.status, 401);
      assert.deepEqual(unknown, wrong);
    },
  },
  {
    name: "refuses a missing, altered or misused token with 401",
    async run(dashboard) {
      const list = `${TABLE_API}/list`;
      const { access_token, refresh_token } = await dashboard.signIn("owner");
      const altered = access_token.replace(/\.[^.]+$/, ".AAAA");
      for (const token of [undefined, altered, refresh_token])
        assert.equal(await statusOf(dashboard.call(list, { token })), 401);
    },
  },
  {
    name: "refuses the token of a session that signed out, before it expires",
    async run(dashboard) {
      const list = `${TABLE_API}/list`;
      const { access_token: token, refresh_token } =
        await dashboard.signIn("viewer");
      assert.equal(await statusOf(dashboard.call(list, { token })), 200);
      const signOut = dashboard.call("/api/auth/logout", {
        method: "POST",
        token,
        body: { token: refresh_token },
      });
      assert.ok((await statusOf(signOut)) < 300);
      await sleep(dashboard.keepsAccessMs);
      assert.equal(await statusOf(dashboard.call(list, { token })), 401);
    },
  },
  {
    name: "shows the page in the menu of a member who may open it",
    async run(dashboard) {
      const { siteLayoutTree } = await dashboard.siteLayout("viewer");
      const { fleet } = siteLayoutTree.children;
      assert.equal(fleet?.hasAccess, true);
      assert.deepEqual(fleet.childrenOrders, ["vehicles"]);
      assert.equal(fleet.children.vehicles?.displayName, "Vehicles");
    },
  },
  {
    name: "gives a member who may not open the page neither its name nor its blocks",
    async run(dashboard) {
      const { siteLayout } = await dashboard.siteLayout("outsider");
      const { route, layout } = await dashboard.page("outsider");
      for (const entry of [siteLayout.pages[PAGE_SLUG], route]) {
        assert.equal(entry?.hasAccess, false);
        assert.equal(entry.displayName, "");
      }
      assert.deepEqual(layout.components, {});
    },
  },
  {
    name: "tells a visitor who has not signed in about no private page",
    async run(dashboard) {
      const { siteLayout } = await dashboard.siteLayout("nobody");
      assert.equal(siteLayout.pages[PAGE_SLUG], undefined);
      assert.equal(siteLayout.pages["/auth"]?.hasAccess, true);
      assert.deepEqual((await dashboard.page("nobody")).layout.components, {});
    },
  },
  {
    name: "draws the table with the actions the member holds",
    async run(dashboard) {
      for (const [who, edit] of [
        ["viewer", false],
        ["editor", true],
      ] as const) {
        const { table } = (await dashboard.page(who)).layout.components;
        assert.equal(table?.componentName, "dms-table-view");
        const { columns, rowActions } = table.options;
        assert.deepEqual(
          columns.map(({ id }) => id),
          COLUMNS,
        );
        assert.deepEqual([rowActions.edit, rowActions.delete], [edit, false]);
      }
    },
  },
  {
    name: "refuses the table itself with 403 to a member without the permission",
    async run(dashboard) {
      const { _id } = await firstVehicle(dashboard);
      const list = await dashboard.as("outsider", `${TABLE_API}/list`);
      const get = await dashboard.as("outsider", `${TABLE_API}/get?id=${_id}`);
      assert.deepEqual([list.status, get.status], [403, 403]);
      assert.deepEqual(list.body, {
        message: "$dms.refusals.permissions.missing_permission",
        params: { permissionId: "fleet.vehicles.table.list" },
      });
    },
  },
  {
    name: "refuses with 403 the edit of a member who may only read, and writes nothing",
    run: (dashboard) =>
      assertRefusedEdit(dashboard, "viewer", 403, { kilometres: 1 }),
  },
  {
    name: "writes the edit of a member who may edit, and only the field sent",
    async run(dashboard) {
      const before = await firstVehicle(dashboard);
      const kilometres = before.kilometres + 1500;
      const edit = dashboard.edit("editor", before._id, { kilometres });
      assert.equal(await statusOf(edit), 200);
      assert.deepEqual(await firstVehicle(dashboard), {
        ...before,
        kilometres,
      });
    },
  },
  {
    name: "refuses with 400 a value the column does not accept, and writes nothing",
    async run(dashboard) {
      for (const body of [{ kilometres: -4 }, { status: "stolen" }])
        await assertRefusedEdit(dashboard, "editor", 400, body);
    },
  },
  {
    name: "sorts numbers as numbers, and counts every row past the page",
    async run(dashboard) {
      const { results: all } = await dashboard.vehicles();
      const descending = all.map(({ kilometres }) => kilometres);
      descending.sort((a, b) => b - a);
      const { results, total } = await dashboard.vehicles(
        "sortKey=kilometres&sortDirection=desc&limit=2",
      );
      assert.deepEqual(
        results.map(({ kilometres }) => kilometres),
        descending.slice(0, 2),
      );
      assert.equal(total, 3);
    },
  },
  {
    name: "searches the searchable columns and filters on a value",
    async run(dashboard) {
      for (const [query, names] of [
        ["search=van", ["Van 12", "Van 7"]],
        ["search=DEF", ["Truck 3"]],
        ["filter_status=is:workshop", ["Truck 3"]],
      ] as const) {
        const { results, total } = await dashboard.vehicles(query);
        assert.deepEqual(results.map(({ name }) => name).sort(), names);
        assert.equal(total, names.length);
      }
    },
  },
  {
    name: "answers 404 for a page nobody registered",
    async run(dashboard) {
      const page = dashboard.as("owner", "/dms/page?path=/nowhere");
      assert.equal(await statusOf(page), 404);
    },
  },
  {
    name: "serves its own protocol major and refuses another with 412 on every call",
    async run(dashboard) {
      const speaking = (version: string) => ({ [HEADER]: version });
      const { body } = await dashboard.call("/dms/protocol");
      assert.deepEqual(body, { version: "1.0" });
      for (const version of ["1.0", "1.9"]) {
        const headers = speaking(version);
        const menu = dashboard.call("/dms/sitelayout", { headers });
        assert.equal(await statusOf(menu), 200);
        const asked = dashboard.call(`/dms/protocol?dashboard=${version}`);
        assert.equal(await statusOf(asked), 200);
      }
      for (const version of ["2.0", "0.9", "10.0", "one"]) {
        const headers = speaking(version);
        for (const answer of [
          await dashboard.call("/dms/sitelayout", { headers }),
          await dashboard.call(`/dms/protocol?dashboard=${version}`),
        ])
          assert.deepEqual(answer, {
            status: 412,
            body: {
              code: "dms_protocol_mismatch",
              server: "1.0",
              dashboard: version,
            },
          });
      }
      const headers = speaking("2.0");
      const signIn = dashboard.call("/api/auth/login", {
        method: "POST",
        headers,
        body: { email: OWNER_EMAIL, password: dashboard.password },
      });
      assert.equal(await statusOf(signIn), 412);
      const edit = { kilometres: 2 };
      await assertRefusedEdit(dashboard, "editor", 412, edit, headers);
    },
  },
];
