import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { CHECKS } from "./checks";
import { Dashboard } from "./dashboard";
import { type HostName, HOSTS, type RunningHost, startHost } from "./host";
import { PLANTS } from "./plants";

const RUNTIME_PACKAGES = [
  "@antelopejs/core",
  "@antelopejs/api",
  "@antelopejs/dms",
];

const running = new Map<HostName, RunningHost>();

function hostOf(name: HostName): RunningHost {
  const host = running.get(name);
  if (!host) throw new Error(`${name} is not running`);
  return host;
}

async function failingChecks(url: string): Promise<string[]> {
  const dashboard = new Dashboard(url);
  const failed: string[] = [];
  for (const check of CHECKS) {
    try {
      await check.run(dashboard);
    } catch {
      failed.push(check.name);
    }
  }
  return failed;
}

void describe("the same pages on every host", () => {
  before(async () => {
    for (const name of HOSTS) running.set(name, await startHost(name));
  });
  after(() => Promise.all([...running.values()].map((host) => host.stop())));

  for (const name of HOSTS)
    void describe(name, () => {
      let dashboard: Dashboard;
      before(() => {
        dashboard = new Dashboard(hostOf(name).url);
      });
      for (const check of CHECKS)
        void it(check.name, () => assert.doesNotReject(check.run(dashboard)));
    });

  void it("draws the same page for each member on every host", async () => {
    const [antelope, ...others] = HOSTS.map(
      (name) => new Dashboard(hostOf(name).url),
    );
    for (const who of [
      "owner",
      "editor",
      "viewer",
      "outsider",
      "nobody",
    ] as const)
      for (const other of others)
        assert.deepEqual(await other.page(who), await antelope?.page(who));
  });

  for (const [name, expected] of [
    ["antelope", RUNTIME_PACKAGES],
    ["adonis", []],
    ["library", ["@antelopejs/dms"]],
  ] as const)
    void it(`${name} loads, of the runtime, the API server and the DMS, ${expected.join(", ") || "none"}`, (test) => {
      const { packages } = hostOf(name);
      const ours = [...packages].filter((id) => id.startsWith("@antelopejs/"));
      test.diagnostic(`${name} loaded ${ours.sort().join(" ")}`);
      assert.deepEqual(
        RUNTIME_PACKAGES.filter((id) => packages.has(id)),
        expected,
      );
    });
});

void describe("a bug planted on purpose fails the suite", () => {
  for (const { bug, edits, caughtBy } of PLANTS)
    for (const name of ["antelope", "adonis"] as const)
      void it(`${bug}, on ${name}`, async (test) => {
        const host = await startHost(name, edits[name]);
        try {
          const failed = await failingChecks(host.url);
          test.diagnostic(`failed: ${failed.join("; ")}`);
          assert.deepEqual(failed, caughtBy);
        } finally {
          await host.stop();
        }
      });
});
