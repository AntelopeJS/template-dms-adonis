import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { type Check, DASHBOARD_CHECKS } from "./checks";
import type { Answer, Dashboard } from "./dashboard";
import { routesOf, showEveryRoute, statusOfEachRoute } from "./every-route";
import {
  FRAMEWORKS,
  type HostName,
  HOSTS,
  type RunningHost,
  startHost,
} from "./host";
import { MODULE_CHECKS } from "./module-checks";
import { PLANTS } from "./plants";
import { DECODES_PARAMETERS, REQUEST_CHECKS } from "./request-checks";

const DMS_CHECKS = [...DASHBOARD_CHECKS, ...REQUEST_CHECKS];
const RUNTIME_PACKAGES = ["@antelopejs/core", "@antelopejs/api"];

/** What a published package does not do yet. The check still runs, and its failure is shown without failing the suite. */
const NOT_RELEASED = new Map([
  [
    `antelope ${DECODES_PARAMETERS}`,
    "@antelopejs/api 1.10.0 leaves path parameters encoded; api#229 is merged and waits for a release",
  ],
]);

/** Runs every host for the tests of the `describe` it is called in, and returns how to reach each. */
function runEveryHost(): (name: HostName) => RunningHost {
  const running = new Map<HostName, RunningHost>();
  before(async () => {
    for (const name of HOSTS) {
      const host = await startHost(name);
      running.set(name, host);
      await showEveryRoute(host.dashboard);
    }
  });
  after(() => Promise.all([...running.values()].map((host) => host.stop())));
  return (name) => {
    const host = running.get(name);
    if (!host) throw new Error(`${name} is not running`);
    return host;
  };
}

const excuseOf = (host: HostName, check: Check) =>
  NOT_RELEASED.get(`${host} ${check.name}`);

async function failingChecks(
  name: HostName,
  host: RunningHost,
): Promise<string[]> {
  const failed: string[] = [];
  for (const check of [...DMS_CHECKS, ...MODULE_CHECKS]) {
    if (excuseOf(name, check)) continue;
    try {
      await check.run(host.dashboard, host.outside);
    } catch {
      failed.push(check.name);
    }
  }
  return failed;
}

void describe("the same modules on every host", () => {
  const hostOf = runEveryHost();
  const runEach = (name: HostName, checks: Check[]) => {
    for (const check of checks)
      void it(check.name, { todo: excuseOf(name, check) }, () => {
        const { dashboard, outside } = hostOf(name);
        return assert.doesNotReject(check.run(dashboard, outside));
      });
  };

  for (const name of HOSTS)
    void describe(name, () => runEach(name, DMS_CHECKS));

  for (const name of FRAMEWORKS) {
    void it(`lists the same routes on ${name} in the API console`, async (test) => {
      const [antelope, other] = await Promise.all([
        routesOf(hostOf("antelope").dashboard),
        routesOf(hostOf(name).dashboard),
      ]);
      test.diagnostic(`${antelope.length} routes compared`);
      assert.deepEqual(other, antelope);
    });

    void it(`gives each member the same menu and the same pages on ${name}`, async (test) => {
      const { dashboard: antelope } = hostOf("antelope");
      const { dashboard: other } = hostOf(name);
      for (const who of ["owner", "editor", "viewer", "outsider"] as const) {
        const menu = await antelope.siteLayout(who);
        assert.deepEqual(await other.siteLayout(who), menu);
        const slugs = Object.keys(menu.siteLayout.pages);
        test.diagnostic(`${who}: ${slugs.length} pages compared`);
        for (const slug of slugs)
          assert.deepEqual(
            comparable(await other.pageAnswer(who, slug), other),
            comparable(await antelope.pageAnswer(who, slug), antelope),
            `${slug} for ${who}`,
          );
      }
    });

    void it(`${name} refuses at once to load a module while it runs`, async () => {
      const { dashboard } = hostOf(name);
      const answer = await dashboard.call("/probe/load", { method: "POST" });
      assert.deepEqual(answer, {
        status: 500,
        body: "LoadModule is not served by this host: change its configuration and restart it",
      });
    });
  }

  void it("nest keeps its own body parser, and its own route wins over the DMS", async () => {
    const { url } = hostOf("nest").dashboard;
    const echo = await fetch(`${url}/own/echo`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ a: 1 }),
    });
    assert.deepEqual(await echo.json(), { nest: { a: 1 } });
    const shared = await fetch(`${url}/probe/order/own`);
    assert.deepEqual(await shared.json(), { route: "nest" });
  });

  for (const [name, expected] of [
    ["antelope", RUNTIME_PACKAGES],
    ["adonis", []],
    ["nest", []],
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

  for (const name of HOSTS)
    void describe(`each module on ${name}`, () => runEach(name, MODULE_CHECKS));
});

void describe("every route of every module", () => {
  const hostOf = runEveryHost();
  for (const who of ["nobody", "outsider", "viewer", "owner"] as const)
    void it(`${who} gets the same status on every host`, async (test) => {
      const routes = await routesOf(hostOf("antelope").dashboard);
      const [antelope, ...others] = await Promise.all(
        (["antelope", ...FRAMEWORKS] as const).map((name) =>
          statusOfEachRoute(hostOf(name).dashboard, who, routes),
        ),
      );
      const refused = antelope.filter((line) => /^40[13] /.test(line));
      test.diagnostic(
        `${antelope.length} routes asked, ${refused.length} refused`,
      );
      for (const [index, other] of others.entries())
        assert.deepEqual(other, antelope, FRAMEWORKS[index]);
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
          const failed = await failingChecks(name, host);
          test.diagnostic(`failed: ${failed.join("; ")}`);
          assert.deepEqual(failed, caughtBy);
        } finally {
          await host.stop();
        }
      });
});
