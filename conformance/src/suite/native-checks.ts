import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { DEMO_ACCOUNTS, NORTH } from "../page/seed";
import { type Check, firstVehicle } from "./checks";
import { type Dashboard, PAGE_SLUG, TABLE_API, Tokens } from "./dashboard";

const HISTORY_TIMEOUT_MS = 5000;
const EXPORT_TIMEOUT_MS = 8000;
/** More than the 200 rows a list answers at a time. */
const MANY_ROWS = 205;
/** An undone write that was reported by mistake may arrive last. */
const LATE_REPORT_MS = 300;
const NOBODY_ID = "00000000-0000-4000-8000-000000000000";

const History = z.object({
  events: z.array(
    z.looseObject({
      action: z.string(),
      changedFields: z.array(z.string()),
      before: z.record(z.string(), z.unknown()).optional(),
      after: z.record(z.string(), z.unknown()).optional(),
      actor: z.object({ kind: z.string(), name: z.string() }),
      origin: z.looseObject({ surface: z.string(), ip: z.string().optional() }),
    }),
  ),
});

const NEW_VEHICLE = {
  name: "Van 99",
  plate: "9-ZZZ-999",
  kilometres: 10,
  status: "available",
};

export async function historyOf(dashboard: Dashboard, id: string) {
  const { body } = await dashboard.call(`/probe/history/default/${id}`);
  return History.parse(body).events;
}

/** The history of a row once it holds `count` events: a write answers before it is recorded. */
export async function historyOnceIt(
  dashboard: Dashboard,
  id: string,
  count: number,
) {
  const deadline = Date.now() + HISTORY_TIMEOUT_MS;
  let events = await historyOf(dashboard, id);
  while (events.length < count && Date.now() < deadline) {
    await sleep(100);
    events = await historyOf(dashboard, id);
  }
  assert.equal(events.length, count, `${events.length} events of ${id}`);
  return events;
}

/** An open dashboard tab on the page: every message the server sends it. */
class Tab {
  readonly messages: string[] = [];
  private constructor(private readonly end: AbortController) {}

  static async open(dashboard: Dashboard, token: string): Promise<Tab> {
    const authorization = `Bearer ${token}`;
    const tab = new Tab(new AbortController());
    const answer = await dashboard.send("/api/realtime/connection", {
      headers: { authorization },
      signal: tab.end.signal,
    });
    void tab.read(answer).catch(() => undefined);
    const connection = await tab.until(/"connectionId":"([^"]+)"/);
    const headers = { "x-realtime-connection": connection };
    const session = await dashboard.call("/api/realtime/session", {
      method: "POST",
      token,
      headers,
    });
    const { sessionId } = z
      .object({ sessionId: z.string() })
      .parse(session.body);
    const page = await dashboard.call(
      "/api/realtime/subscribe/fleet.vehicles",
      { method: "POST", token, headers: { "x-realtime-session": sessionId } },
    );
    assert.equal(z.object({ ok: z.boolean() }).parse(page.body).ok, true);
    return tab;
  }

  private async read({ body }: Response): Promise<void> {
    if (!body) return;
    const text = new TextDecoder();
    for await (const chunk of body)
      this.messages.push(text.decode(chunk, { stream: true }));
  }

  /** What `pattern` captures in the messages so far, once it does. */
  async until(pattern: RegExp): Promise<string> {
    const deadline = Date.now() + HISTORY_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const found = pattern.exec(this.messages.join(""));
      if (found) return found[1] ?? found[0];
      await sleep(50);
    }
    throw new Error(`No ${pattern} in ${this.messages.join("")}`);
  }

  close(): void {
    this.end.abort();
  }
}

/** Exports the table as the dashboard does, and returns the lines of the file, or the status of a refusal. */
async function exportTable(
  dashboard: Dashboard,
  token: string,
  query = "",
): Promise<string[] | number> {
  const address = `${TABLE_API}/export`;
  const start = await dashboard.call(`${address}/start?${query}`, { token });
  if (start.status >= 300) return start.status;
  const { jobId } = z.object({ jobId: z.string() }).parse(start.body);
  const deadline = Date.now() + EXPORT_TIMEOUT_MS;
  for (;;) {
    const { body } = await dashboard.call(`${address}/status/${jobId}`, {
      token,
    });
    const { status, error } = z
      .object({ status: z.string(), error: z.string().optional() })
      .parse(body);
    if (status === "completed") break;
    assert.ok(status !== "failed" && Date.now() < deadline, error ?? status);
    await sleep(50);
  }
  const stranger = await dashboard.as("outsider", `${address}/status/${jobId}`);
  assert.equal(stranger.status, 403);
  const file = await dashboard.call(`${address}/download/${jobId}`, { token });
  assert.equal(file.status, 200);
  return String(file.body).replace("\uFEFF", "").trim().split(/\r?\n/);
}

const Claims = z.object({ tenantId: z.string(), sessionId: z.string() });
const ToolAnswer = z.object({
  result: z.object({ content: z.array(z.object({ text: z.string() })) }),
});

/** Calls a tool of the DMS as the AI agent of the member `token` belongs to, and returns what it reads. */
async function askAsAgent(
  dashboard: Dashboard,
  who: keyof typeof DEMO_ACCOUNTS,
  token: string,
  calls: [name: string, input: object][],
): Promise<unknown[]> {
  const claims = Buffer.from(token.split(".")[1] ?? "", "base64url");
  const session = Claims.parse(JSON.parse(claims.toString()));
  const issued = await dashboard.call("/probe/agent", {
    method: "POST",
    body: { ...session, userId: DEMO_ACCOUNTS[who].email },
  });
  const agent = z.object({ token: z.string() }).parse(issued.body).token;
  const answers: unknown[] = [];
  for (const [index, [name, input]] of calls.entries()) {
    const answer = await dashboard.call("/dms/mcp", {
      method: "POST",
      token: agent,
      headers: { accept: "application/json, text/event-stream" },
      body: {
        jsonrpc: "2.0",
        id: index + 1,
        method: "tools/call",
        params: { name, arguments: input },
      },
    });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    const [content] = ToolAnswer.parse(answer.body).result.content;
    answers.push(JSON.parse(content?.text ?? "null"));
  }
  return answers;
}

/** What a page does beyond `DASHBOARD_CHECKS`, whoever wrote it: AntelopeJS passes them too. */
export const PAGE_CHECKS: Check[] = [
  {
    name: "creates and deletes a row for a member who may, and for nobody else",
    async run(dashboard) {
      const create = (who: "owner" | "editor") =>
        dashboard.as(who, `${TABLE_API}/new`, {
          method: "POST",
          body: NEW_VEHICLE,
        });
      assert.equal((await create("editor")).status, 403);
      const created = await create("owner");
      assert.ok(created.status < 300, JSON.stringify(created));
      const { results } = await dashboard.vehicles("search=9-ZZZ");
      assert.equal(results.length, 1);
      const id = results[0]?._id ?? "";
      const remove = (who: "owner" | "editor") =>
        dashboard.as(who, `${TABLE_API}/delete?id=${id}`, { method: "DELETE" });
      assert.equal((await remove("editor")).status, 403);
      assert.ok((await remove("owner")).status < 300);
      assert.equal((await dashboard.vehicles("search=9-ZZZ")).total, 0);
      const actions = (await historyOnceIt(dashboard, id, 2)).map(
        ({ action }) => action,
      );
      assert.deepEqual(actions, ["delete", "create"]);
    },
  },
  {
    name: "keeps who changed what in the history, with the values before and after",
    async run(dashboard) {
      const { _id, kilometres } = await firstVehicle(dashboard);
      const { length } = await historyOf(dashboard, _id);
      const next = kilometres + 7;
      await dashboard.edit("editor", _id, { kilometres: next });
      const [event] = await historyOnceIt(dashboard, _id, length + 1);
      const { action, changedFields, before, after, actor, origin } =
        event ?? {};
      assert.deepEqual(
        { action, changedFields, before, after, actor: actor?.name },
        {
          action: "update",
          changedFields: ["kilometres"],
          before: { kilometres },
          after: { kilometres: next },
          actor: "Eddy Editor",
        },
      );
      assert.equal(origin?.surface, "dashboard");
      assert.match(origin?.ip ?? "", /127\.0\.0\.1$/);
    },
  },
  {
    name: "shows a change in the tabs already open on the page",
    async run(dashboard) {
      const { access_token: token } = await dashboard.signIn("viewer");
      const tab = await Tab.open(dashboard, token);
      try {
        const { _id, kilometres } = await firstVehicle(dashboard);
        await dashboard.edit("editor", _id, { kilometres: kilometres + 1 });
        await tab.until(new RegExp(`"updated"[^\n]*${_id}`));
      } finally {
        tab.close();
      }
    },
  },
  {
    name: "refuses a member at once when their role no longer grants the page",
    async run(dashboard) {
      const { role: name } = DEMO_ACCOUNTS.viewer;
      const grant = async (permissions: string[]) => {
        const { body } = await dashboard.call("/probe/role/default", {
          method: "PUT",
          body: { name, permissions },
        });
        return z.object({ permissions: z.array(z.string()) }).parse(body)
          .permissions;
      };
      const list = async () =>
        (await dashboard.as("viewer", `${TABLE_API}/list`)).status;
      assert.equal(await list(), 200);
      const granted = await grant([]);
      try {
        await sleep(dashboard.keepsAccessMs);
        assert.equal(await list(), 403);
      } finally {
        await grant(granted);
        await sleep(dashboard.keepsAccessMs);
      }
      assert.equal(await list(), 200);
    },
  },
  {
    name: "answers 404 for a row that is not there, whatever its id looks like",
    async run(dashboard) {
      for (const id of [NOBODY_ID, "nothing", "'"]) {
        const path = `${TABLE_API}/get?id=${encodeURIComponent(id)}`;
        assert.equal((await dashboard.as("viewer", path)).status, 404, id);
      }
    },
  },
  {
    name: "searches for the text as it is written, a % included",
    async run(dashboard) {
      for (const text of ["%%", "__", "Van%"]) {
        const query = `search=${encodeURIComponent(text)}`;
        assert.equal((await dashboard.vehicles(query)).total, 0, text);
      }
    },
  },
];

/** The token of the owner in the second workspace: the permission to write is theirs, so only the workspace can refuse. */
export async function signInNorth(dashboard: Dashboard): Promise<string> {
  const { refresh_token: refreshToken } = await dashboard.signIn("owner");
  const moved = await dashboard.call("/api/auth/switch-tenant", {
    method: "POST",
    body: { refreshToken, tenantId: NORTH },
  });
  return Tokens.parse(moved.body).access_token;
}

/** What only an application with its own database has: rows kept apart by workspace, and writes the DMS does not see. */
export const NATIVE_CHECKS: Check[] = [
  {
    name: "shows and changes the rows of the member's workspace alone",
    async run(dashboard) {
      const token = await signInNorth(dashboard);
      const list = await dashboard.call(`${TABLE_API}/list`, { token });
      const { results, total } = z
        .object({
          results: z.array(z.object({ name: z.string() })),
          total: z.number(),
        })
        .parse(list.body);
      assert.deepEqual(
        [results.map(({ name }) => name), total],
        [["Van 40"], 1],
      );
      const other = await firstVehicle(dashboard);
      const get = `${TABLE_API}/get?id=${other._id}`;
      const edit = `${TABLE_API}/edit?id=${other._id}`;
      const read = await dashboard.call(get, { token });
      const write = await dashboard.call(edit, {
        method: "PUT",
        token,
        body: { kilometres: 1 },
      });
      const removal = `${TABLE_API}/delete?id=${other._id}`;
      const removed = await dashboard.call(removal, {
        method: "DELETE",
        token,
      });
      assert.deepEqual([read.status, write.status], [404, 404]);
      assert.notEqual(removed.status, 403);
      assert.deepEqual(await firstVehicle(dashboard), other);
    },
  },
  {
    name: "exports the rows the member searched for, and only for who may export",
    async run(dashboard) {
      const { access_token: owner } = await dashboard.signIn("owner");
      const file = await exportTable(
        dashboard,
        owner,
        "search=van&sortKey=name&sortDirection=desc",
      );
      const { results } = await dashboard.vehicles(
        "search=van&sortKey=name&sortDirection=desc",
      );
      const rows = results.map(({ name, plate, kilometres, status }) =>
        [name, plate, kilometres, status].join(","),
      );
      assert.equal(rows.length, 2);
      assert.deepEqual(file, ["name,plate,kilometres,status", ...rows]);
      const { access_token: editor } = await dashboard.signIn("editor");
      assert.equal(await exportTable(dashboard, editor), 403);
      assert.equal(await exportTable(dashboard, "nothing"), 401);
    },
  },
  {
    name: "exports every row of the member's workspace, past the first page",
    async run(dashboard) {
      const token = await signInNorth(dashboard);
      const ids: string[] = [];
      for (let row = 0; row < MANY_ROWS; row++) {
        const { body } = await dashboard.call(`${TABLE_API}/new`, {
          method: "POST",
          token,
          body: { ...NEW_VEHICLE, name: `Many ${row}` },
        });
        ids.push(z.object({ id: z.string() }).parse(body).id);
      }
      try {
        const file = await exportTable(dashboard, token);
        assert.ok(Array.isArray(file));
        const names = file.slice(1).map((line) => line.split(",")[0]);
        assert.equal(new Set(names).size, MANY_ROWS + 1);
        assert.equal(names.length, MANY_ROWS + 1);
        assert.ok(names.includes("Van 40"));
      } finally {
        const query = ids.map((id) => `id=${id}`).join("&");
        await dashboard.call(`${TABLE_API}/delete?${query}`, {
          method: "DELETE",
          token,
        });
      }
    },
  },
  {
    name: "lets the AI agent of a member read, filter and compute on their rows alone",
    async run(dashboard) {
      const table = { page: PAGE_SLUG, table: "table" };
      const filters = [{ field: "status", mode: "is", value: "available" }];
      const { access_token: token } = await dashboard.signIn("owner");
      const [pages, read, , sum] = await askAsAgent(dashboard, "owner", token, [
        ["data_list_pages", {}],
        ["data_read_rows", { ...table, filters, sortField: "name" }],
        ["data_load", { ...table, name: "cars" }],
        [
          "data_compute",
          { code: "return cars.reduce((sum, car) => sum + car.kilometres, 0)" },
        ],
      ]);
      const { results } = await dashboard.vehicles();
      const Rows = z.object({ rows: z.array(z.object({ name: z.string() })) });
      assert.match(JSON.stringify(pages), /"path":"\/fleet\/vehicles"/);
      assert.deepEqual(
        Rows.parse(read).rows.map(({ name }) => name),
        results
          .filter(({ status }) => status === "available")
          .map(({ name }) => name),
      );
      assert.deepEqual(sum, {
        result: results.reduce(
          (total, { kilometres }) => total + kilometres,
          0,
        ),
      });
      const north = await signInNorth(dashboard);
      const [far] = await askAsAgent(dashboard, "owner", north, [
        ["data_read_rows", table],
      ]);
      assert.deepEqual(
        Rows.parse(far).rows.map(({ name }) => name),
        ["Van 40"],
      );
    },
  },
  {
    name: "refuses a field the page does not show, and writes nothing",
    async run(dashboard) {
      const before = await firstVehicle(dashboard);
      for (const field of ["workspaceId", "workspace_id", "id"]) {
        const edit = await dashboard.as(
          "editor",
          `${TABLE_API}/edit?id=${before._id}`,
          { method: "PUT", body: { kilometres: 5, [field]: NORTH } },
        );
        assert.equal(edit.status, 400, field);
      }
      assert.deepEqual(await firstVehicle(dashboard), before);
    },
  },
  {
    name: "refuses a value the column cannot hold, and writes nothing",
    async run(dashboard) {
      const { _id } = await firstVehicle(dashboard);
      const before = await firstVehicle(dashboard);
      for (const kilometres of [1.5, 1e12, "12", null, true])
        assert.equal(
          (
            await dashboard.as("editor", `${TABLE_API}/edit?id=${_id}`, {
              method: "PUT",
              body: { kilometres },
            })
          ).status,
          400,
          String(kilometres),
        );
      assert.deepEqual(await firstVehicle(dashboard), before);
    },
  },
  {
    name: "records a write the application makes itself, and none that it undoes",
    async run(dashboard) {
      const { results } = await dashboard.vehicles("search=Van 7");
      const [vehicle] = results;
      assert.ok(vehicle);
      const { length } = await historyOf(dashboard, vehicle._id);
      const post = (path: string) =>
        dashboard.call(`/own/${path}/${vehicle._id}`, { method: "POST" });
      assert.ok((await post("undone")).status < 300);
      assert.ok((await post("service")).status < 300);
      const [event] = await historyOnceIt(dashboard, vehicle._id, length + 1);
      assert.deepEqual(
        [event?.actor.kind, event?.changedFields],
        ["system", ["status"]],
      );
      await dashboard.edit("editor", vehicle._id, { status: "available" });
      await historyOnceIt(dashboard, vehicle._id, length + 2);
      await sleep(LATE_REPORT_MS);
      await historyOnceIt(dashboard, vehicle._id, length + 2);
    },
  },
];
