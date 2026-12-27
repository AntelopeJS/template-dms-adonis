import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import type { Check } from "../checks";
import type { Dashboard } from "../dashboard";

const PROCEDURES = "/api/automation/procedures";
const POLLS = 25;

const Created = z.object({ _id: z.string() });
const Runs = z.array(z.object({ status: z.string() }));

/** The run is kept after the webhook has its answer. */
async function runsOf(dashboard: Dashboard, id: string): Promise<string[]> {
  for (let poll = 0; poll < POLLS; poll += 1) {
    const { body } = await dashboard.as("owner", `${PROCEDURES}/${id}/runs`);
    const runs = Runs.parse(body).map(({ status }) => status);
    if (runs.length > 0) return runs;
    await sleep(200);
  }
  return [];
}

export const AUTOMATION_CHECKS: Check[] = [
  {
    name: "automation: answers the webhook of a procedure while it is on, and keeps the run",
    async run(dashboard) {
      const procedure = { name: "Orders", trigger: "webhook" };
      const create = { method: "POST", body: procedure };
      const refused = await dashboard.as("viewer", `${PROCEDURES}/new`, create);
      assert.equal(refused.status, 403);
      const created = await dashboard.as("owner", `${PROCEDURES}/new`, create);
      const { _id: id } = Created.parse(created.body);
      const callWebhook = async () => {
        const order = { method: "POST", body: { order: 1 } };
        return (await dashboard.call("/webhooks/orders", order)).status;
      };
      const turn = (enabled: boolean) =>
        dashboard.as("owner", `${PROCEDURES}/${id}/enabled`, {
          method: "PUT",
          body: { enabled },
        });
      assert.equal(await callWebhook(), 404);
      await turn(true);
      assert.equal(await callWebhook(), 200);
      assert.deepEqual(await runsOf(dashboard, id), ["ok"]);
      await turn(false);
      assert.equal(await callWebhook(), 404);
    },
  },
];
