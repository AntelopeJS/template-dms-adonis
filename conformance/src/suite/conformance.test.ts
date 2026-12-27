import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { type Check, DASHBOARD_CHECKS } from "./checks";
import type { Answer, Dashboard } from "./dashboard";
import { type HostName, HOSTS, type RunningHost, startHost } from "./host";
import { PLANTS } from "./plants";
import { DECODES_PARAMETERS, REQUEST_CHECKS } from "./request-checks";

const CHECKS = [...DASHBOARD_CHECKS, ...REQUEST_CHECKS];
const RUNTIME_PACKAGES = ["@antelopejs/core", "@antelopejs/api"];

/** What a published package does not do yet. The check still runs, and its failure is shown without failing the suite. */
const NOT_RELEASED = new Map([
  [
    `antelope ${DECODES_PARAMETERS}`,
    "@antelopejs/api 1.10.0 leaves path parameters encoded; api#229 is merged and waits for a release",
  ],
]);

const running = new Map<HostName, RunningHost>();

function hostOf(name: HostName): RunningHost {
  const host = running.get(name);
  if (!host) throw new Error(`${name} is not running`);
  return host;
}

const excuseOf = (host: HostName, check: Check) =>
  NOT_RELEASED.get(`${host} ${check.name}`);

async function failingChecks(
  host: HostName,
  dashboard: Dashboard,
): Promise<string[]> {
  const failed: string[] = [];
  for (const check of CHECKS) {
    if (excuseOf(host, check)) continue;
    try {
      await check.run(dashboard);
    } catch {
      failed.push(check.name);
    }
  }
  return failed;
}

void describe("the same modules on every host", () => {
  before(async () => {
    for (const name of HOSTS) running.set(name, await startHost(name));
  });
  after(() => Promise.all([...running.values()].map((host) => host.stop())));

  for (const name of HOSTS)
    void describe(name, () => {
      for (const check of CHECKS)
        void it(check.name, { todo: excuseOf(name, check) }, () =>
          assert.doesNotReject(check.run(hostOf(name).dashboard)),
        );
    });

  void it("gives each member the same menu and the same pages on both hosts", async (test) => {
    const { dashboard: antelope } = hostOf("antelope");
    const { dashboard: adonis } = hostOf("adonis");
    for (const who of ["owner", "editor", "viewer", "outsider"] as const) {
      const menu = await antelope.siteLayout(who);
      assert.deepEqual(await adonis.siteLayout(who), menu);
      const slugs = Object.keys(menu.siteLayout.pages);
      test.diagnostic(`${who}: ${slugs.length} pages compared`);
      for (const slug of slugs)
        assert.deepEqual(
          comparable(await adonis.pageAnswer(who, slug), adonis),
          comparable(await antelope.pageAnswer(who, slug), antelope),
          `${slug} for ${who}`,
        );
    }
  });

  for (const [name, expected] of [
    ["antelope", RUNTIME_PACKAGES],
    ["adonis", []],
  ] as const)
    void it(`${name} loads, of the runtime and its API server, ${expected.join(" and ") || "nothing"}`, (test) => {
      const { packages } = hostOf(name);
      const ours = [...packages].filter((id) => id.startsWith("@antelopejs/"));
      test.diagnostic(`${name} loaded ${ours.sort().join(" ")}`);
      assert.deepEqual(
        RUNTIME_PACKAGES.filter((id) => packages.has(id)),
        expected,
      );
    });

  void it("adonis refuses at once to load a module while it runs", async () => {
    const { dashboard } = hostOf("adonis");
    const answer = await dashboard.call("/probe/load", { method: "POST" });
    assert.deepEqual(answer, {
      status: 500,
      body: "LoadModule is not served by this host: change its configuration and restart it",
    });
  });
});

/** An answer without what a host makes anew each time: its own address and its signed tokens. */
function comparable(answer: Answer, { url, origin }: Dashboard) {
  return JSON.stringify(answer, null, 1)
    .replaceAll(url, "http://host")
    .replaceAll(origin, "http://dashboard")
    .replaceAll(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, "a signed token");
}

void describe("a host that is asked to stop", () => {
  for (const name of HOSTS)
    void it(`${name} finishes the running request, ends the streams and stops its modules in order`, async () => {
      const host = await startHost(name);
      try {
        const slow = host.dashboard.call("/probe/slow");
        const stream = await host.dashboard.send("/probe/stream");
        const streamEnd = stream.text().catch(() => "cut");
        assert.deepEqual(await host.terminate(), ["drain", "stop", "destroy"]);
        assert.deepEqual(await slow, {
          status: 200,
          body: { isFinished: true },
        });
        await streamEnd;
      } finally {
        await host.stop();
      }
    });
});

void describe("a bug planted on purpose fails the suite", () => {
  for (const { bug, edits, caughtBy } of PLANTS)
    for (const [name, edit] of edits)
      void it(`${bug}, on ${name}`, async (test) => {
        const host = await startHost(name, edit);
        try {
          const failed = await failingChecks(name, host.dashboard);
          test.diagnostic(`failed: ${failed.join("; ")}`);
          assert.deepEqual(failed, caughtBy);
        } finally {
          await host.stop();
        }
      });
});
