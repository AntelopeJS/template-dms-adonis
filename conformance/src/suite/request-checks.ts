import assert from "node:assert/strict";
import { z } from "zod";
import type { Check } from "./checks";
import type { Dashboard } from "./dashboard";

const BYTES = Buffer.from([1, 2, 255]);

const Monitored = z.object({ monitored: z.array(z.string()) });

async function assertAnswers(
  dashboard: Dashboard,
  answers: Array<[path: string, body: Record<string, string>]>,
): Promise<void> {
  for (const [path, body] of answers)
    assert.deepEqual(await dashboard.call(`/probe/${path}`), {
      status: 200,
      body,
    });
}

/** Reads a stream up to its first event, then leaves it. */
async function firstEvent(answer: Response): Promise<string> {
  assert.ok(answer.body, "the answer has no body");
  let text = "";
  for await (const chunk of answer.body.pipeThrough(new TextDecoderStream())) {
    text += chunk;
    if (text.includes("\n\n")) break;
  }
  return text;
}

/** Its name is how `conformance.test.ts` excuses the host that does not do it yet. */
export const DECODES_PARAMETERS =
  "decodes each path parameter once, after the segments matched";

export const GUARDS_CLASS =
  "runs the guard of a class before each of its routes";

/** How a host must read a request and send an answer, whatever the module that runs the route. */
export const REQUEST_CHECKS: Check[] = [
  {
    name: DECODES_PARAMETERS,
    run: (dashboard) =>
      assertAnswers(dashboard, [
        ["parameter/sci%20fi", { value: "sci fi" }],
        ["parameter/caf%C3%A9", { value: "café" }],
        ["parameter/a%2Fb", { value: "a/b" }],
        ["parameter/100%2525", { value: "100%25" }],
        ["rest/a%20b/c%2Fd", { path: "a b/c/d" }],
      ]),
  },
  {
    name: "leaves a malformed escape and a plus sign as they were sent",
    run: (dashboard) =>
      assertAnswers(dashboard, [
        ["parameter/%E9%20", { value: "%E9%20" }],
        ["parameter/%", { value: "%" }],
        ["rest/%E9/x", { path: "%E9/x" }],
        ["parameter/a+b", { value: "a+b" }],
      ]),
  },
  {
    name: "chooses the narrowest route, whatever the order they registered in",
    run: (dashboard) =>
      assertAnswers(dashboard, [
        ["order/fixed", { route: "fixed" }],
        ["order/other", { route: "named" }],
        ["file/report.json", { name: "report" }],
        ["rest/a/b", { path: "a/b" }],
        ["rest/a/b/end", { before: "a/b" }],
      ]),
  },
  {
    name: "gives a route the bytes of the body, whatever its type",
    async run(dashboard) {
      for (const type of [
        "image/png",
        "text/plain",
        "application/json",
        "application/x-www-form-urlencoded",
        "multipart/form-data; boundary=x",
      ]) {
        const answer = await dashboard.send("/probe/body", {
          method: "PUT",
          headers: { "content-type": type },
          body: BYTES,
        });
        assert.deepEqual(
          await answer.json(),
          { bytes: BYTES.toString("base64") },
          type,
        );
      }
    },
  },
  {
    name: "answers 400 to a broken body, the thrown answer, and 500 to an error",
    async run(dashboard) {
      const broken = await dashboard.send("/probe/json", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: '{"a":',
      });
      assert.equal(broken.status, 400);
      assert.match(await broken.text(), /^Malformed request: /);
      assert.deepEqual(await dashboard.call("/probe/thrown/result"), {
        status: 409,
        body: { code: "taken" },
      });
      assert.deepEqual(await dashboard.call("/probe/thrown/error"), {
        status: 500,
        body: "it broke",
      });
    },
  },
  {
    name: GUARDS_CLASS,
    async run(dashboard) {
      for (const [who, status] of [
        ["nobody", 401],
        ["viewer", 403],
        ["owner", 200],
      ] as const) {
        const { status: read } = await dashboard.as(who, "/probe/owner/route");
        const write = await dashboard.as(who, "/probe/owner/body", {
          method: "POST",
          body: {},
        });
        assert.deepEqual([read, write.status], [status, status], who);
      }
    },
  },
  {
    name: "runs what surrounds a route in order, and stops at a prefix that answers",
    async run(dashboard) {
      const passed = await dashboard.send("/probe/around/passed");
      assert.deepEqual(
        ["x-prefix", "x-handler", "x-postfix"].map((name) =>
          passed.headers.get(name),
        ),
        ["ran", "ran", "after 200"],
      );
      const stopped = await dashboard.send("/probe/around/stopped");
      assert.equal(stopped.status, 403);
      assert.equal(stopped.headers.get("x-prefix"), null);
      assert.deepEqual(await stopped.json(), { by: "prefix" });
    },
  },
  {
    name: "shows a monitor every answer, and lets it change none",
    async run(dashboard) {
      const watched = await dashboard.send("/probe/parameter/watched");
      assert.equal(watched.status, 200);
      await dashboard.call("/probe/thrown/result");
      const { monitored } = Monitored.parse(
        (await dashboard.call("/probe/monitored")).body,
      );
      assert.deepEqual(monitored.slice(-2), [
        "/probe/parameter/watched 200 /probe/parameter/:value",
        "/probe/thrown/result 409 /probe/thrown/:kind",
      ]);
    },
  },
  {
    name: "answers HEAD with the headers of GET and no body",
    async run(dashboard) {
      const answer = await dashboard.send("/probe/around/passed", {
        method: "HEAD",
      });
      assert.equal(answer.status, 200);
      assert.equal(answer.headers.get("x-handler"), "ran");
      assert.equal(await answer.text(), "");
    },
  },
  {
    name: "lets the dashboard's origin call it, and no other",
    async run(dashboard) {
      const allowed = async (origin: string, method = "GET") => {
        const { status, headers } = await dashboard.send("/probe/parameter/a", {
          method,
          headers: { origin, "access-control-request-method": "PUT" },
        });
        return [status, headers.get("access-control-allow-origin")];
      };
      const preflight = await allowed(dashboard.origin, "OPTIONS");
      assert.deepEqual(preflight, [204, dashboard.origin]);
      const foreign = await allowed("http://elsewhere.test", "OPTIONS");
      assert.deepEqual(foreign, [204, "false"]);
      const { headers } = await dashboard.send("/probe/parameter/a", {
        headers: { origin: dashboard.origin },
      });
      assert.equal(
        headers.get("access-control-allow-origin"),
        dashboard.origin,
      );
    },
  },
  {
    name: "sends a stream as it is written, and greets a realtime connection",
    async run(dashboard) {
      const signal = AbortSignal.timeout(5000);
      const stream = await dashboard.send("/probe/stream", { signal });
      assert.equal(stream.headers.get("content-type"), "text/event-stream");
      assert.equal(await firstEvent(stream), "data: open\n\n");
      const { access_token } = await dashboard.signIn("viewer");
      const realtime = await dashboard.send("/api/realtime/connection", {
        headers: { authorization: `Bearer ${access_token}` },
        signal,
      });
      assert.match(await firstEvent(realtime), /^event: hello\n/);
    },
  },
  {
    name: "answers a route added while it runs, until the module removes it",
    async run(dashboard) {
      const callHook = async () => {
        const answer = dashboard.call("/hooks/probe", { method: "POST" });
        return (await answer).status;
      };
      assert.equal(await callHook(), 404);
      await dashboard.call("/probe/hook", { method: "PUT" });
      assert.equal(await callHook(), 200);
      await dashboard.call("/probe/hook", { method: "DELETE" });
      assert.equal(await callHook(), 404);
    },
  },
  {
    name: "tells a module what runs around it, and in which order it started",
    async run(dashboard) {
      const { body } = await dashboard.call("/probe/host");
      assert.deepEqual(body, {
        runtime: { dev: false, env: "production" },
        module: "dms-conformance",
        status: "active",
        isRunning: true,
        provided: { database: true, redis: false },
        lifecycle: ["construct", "start", "ModulesStarted"],
      });
    },
  },
];
