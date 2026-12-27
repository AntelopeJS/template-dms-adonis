import assert from "node:assert/strict";
import { z } from "zod";
import type { Check } from "../checks";
import type { Call } from "../dashboard";

const API = "/api/mailing";
const RECIPIENT = "reader@elsewhere.test";

const Created = z.object({ _id: z.string() });
const Content = z.object({
  revision: z.number(),
  testData: z.record(z.string(), z.unknown()),
});
const Sent = z.object({ results: z.array(z.object({ status: z.string() })) });

export const MAILING_CHECKS: Check[] = [
  {
    name: "mailing: sends a published template to the mail server, and refuses a member who may not send",
    async run(dashboard, { inbox }) {
      const post = (path: string, call: Call) =>
        dashboard.as("owner", `${API}/${path}`, { method: "POST", ...call });
      const created = await post("tables/templates/new", {
        body: { slug: "order", name: "Order", starterId: "order-confirmed" },
      });
      const template = `templates/${Created.parse(created.body)._id}`;
      const content = await dashboard.as("owner", `${API}/${template}/content`);
      const { revision, testData } = Content.parse(content.body);
      const mail = { body: { to: [RECIPIENT], data: testData } };
      const published = await post(`${template}/publish`, {
        body: { revision },
      });
      assert.equal(published.status, 200);

      const refused = await dashboard.as("viewer", `${API}/${template}/send`, {
        method: "POST",
        ...mail,
      });
      assert.equal(refused.status, 403);
      const { results } = Sent.parse(
        (await post(`${template}/send`, mail)).body,
      );
      assert.deepEqual(
        results.map(({ status }) => status),
        ["sent"],
      );
      const received = await inbox.mailWith(`To: ${RECIPIENT}`);
      assert.match(received, /Julie/, "the variables are filled in");
    },
  },
];
