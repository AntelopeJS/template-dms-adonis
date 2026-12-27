import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { type Check, DASHBOARD_CHECKS, firstVehicle } from "./checks";
import { PAGE_SLUG, TABLE_API } from "./dashboard";
import { NATIVE_HOSTS, type RunningHost, startHost } from "./host";
import {
  historyOf,
  historyOnceIt,
  NATIVE_CHECKS,
  PAGE_CHECKS,
  signInNorth,
} from "./native-checks";
import { KEEPS_ACCESS_MS } from "./native-parts";
import {
  NATIVE_PLANTS,
  NO_WORKSPACE_FILTER,
  REFUSED_STARTS,
} from "./native-plants";

/** The DMS writes when a member was last seen after it let them in. */
const LAST_SEEN_IS_WRITTEN_MS = 500;
const ALL_CHECKS = [...DASHBOARD_CHECKS, ...PAGE_CHECKS, ...NATIVE_CHECKS];

void describe("the same page, written in each framework", () => {
  for (const name of ["antelope", ...NATIVE_HOSTS] as const)
    void describe(name, () => {
      let host: RunningHost;
      before(async () => {
        host = await startHost(name);
      });
      after(() => host.stop());
      const checks =
        name === "antelope"
          ? [...DASHBOARD_CHECKS, ...PAGE_CHECKS]
          : ALL_CHECKS;
      for (const check of checks)
        void it(check.name, () =>
          assert.doesNotReject(check.run(host.dashboard, host.outside)),
        );
    });
});

void describe("an application that forgets a check does not start", () => {
  for (const { name, mistake, edit, says } of REFUSED_STARTS)
    void it(`${mistake}, on ${name}`, () =>
      assert.rejects(async () => {
        const host = await startHost(name, edit);
        await host.stop();
      }, says));
});

async function failingChecks(host: RunningHost, checks: Check[]) {
  const failed: string[] = [];
  for (const check of checks)
    try {
      await check.run(host.dashboard, host.outside);
    } catch {
      failed.push(check.name);
    }
  return failed;
}

void describe("a bug planted in the SDK fails the suite", () => {
  for (const { bug, edits, caughtBy } of NATIVE_PLANTS)
    for (const name of NATIVE_HOSTS.filter((host) => edits[host]))
      void it(`${bug}, on ${name}`, async () => {
        const host = await startHost(name, edits[name]);
        try {
          assert.deepEqual(await failingChecks(host, ALL_CHECKS), caughtBy);
        } finally {
          await host.stop();
        }
      });
});

void describe("a query that forgets the workspace", () => {
  for (const name of NATIVE_HOSTS)
    void it(`still cannot write a row of another one, on ${name}`, async () => {
      const host = await startHost(name, NO_WORKSPACE_FILTER[name]);
      try {
        const { dashboard } = host;
        const token = await signInNorth(dashboard);
        const row = await firstVehicle(dashboard);
        const read = await dashboard.call(`${TABLE_API}/get?id=${row._id}`, {
          token,
        });
        assert.equal(read.status, 200, "the planted query reads the row");
        for (const [method, path] of [
          ["PUT", "edit"],
          ["DELETE", "delete"],
        ]) {
          const write = await dashboard.call(
            `${TABLE_API}/${path}?id=${row._id}`,
            { method, token, body: { kilometres: 1 } },
          );
          assert.equal(write.status, 404, method);
        }
        assert.deepEqual(await firstVehicle(dashboard), row);
      } finally {
        await host.stop();
      }
    });
});

void describe("a member signed out through another server", () => {
  for (const name of NATIVE_HOSTS)
    void it(`works on ${name} until the access it kept is too old, and no longer`, async () => {
      const host = await startHost(name);
      try {
        const list = async () =>
          (await host.dashboard.as("viewer", `${TABLE_API}/list`)).status;
        assert.equal(await list(), 200);
        await sleep(LAST_SEEN_IS_WRITTEN_MS);
        await host.signOutElsewhere();
        assert.equal(await list(), 200);
        await sleep(KEEPS_ACCESS_MS);
        assert.equal(await list(), 401);
      } finally {
        await host.stop();
      }
    });
});

void describe("an application beside a DMS that stops", () => {
  void it("keeps its writes and reports them once the DMS is back, then its page returns by itself", async () => {
    const host = await startHost("native-python");
    try {
      const { dashboard } = host;
      const { _id, kilometres } = await firstVehicle(dashboard);
      await dashboard.edit("editor", _id, { kilometres: kilometres + 1 });
      await historyOnceIt(dashboard, _id, 1);
      await host.stopDms?.();
      const next = kilometres + 2;
      const edit = await dashboard.edit("editor", _id, { kilometres: next });
      assert.equal(edit.status, 200);
      await sleep(KEEPS_ACCESS_MS);
      const late = await dashboard.edit("editor", _id, { kilometres: 1 });
      assert.equal(late.status, 503);
      await host.startDms?.();
      const [event] = await historyOnceIt(dashboard, _id, 2);
      assert.deepEqual(event?.after, { kilometres: next });
      await host.stopDms?.();
      await host.startDms?.();
      await sleep(KEEPS_ACCESS_MS);
      const { siteLayout } = await dashboard.siteLayout("viewer");
      assert.equal(siteLayout.pages[PAGE_SLUG]?.hasAccess, true);
      assert.equal((await historyOf(dashboard, _id)).length, 2);
    } finally {
      await host.stop();
    }
  });
});
