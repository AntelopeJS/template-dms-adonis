import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { z } from "zod";
import type { Check } from "../checks";
import { Tokens } from "../dashboard";

const PLANS = "/api/saas/plans";
const FREE_PLAN = {
  slug: "starter",
  name: { en: "Starter" },
  description: { en: "To begin" },
  price: 0,
  currency: "EUR",
  interval: "month",
  audience: "individual",
};

const Pricing = z.object({ plans: z.array(z.object({ slug: z.string() })) });
const Workspaces = z.array(
  z.object({ name: z.string(), isOwner: z.boolean(), status: z.string() }),
);

/** The header Stripe signs `payload` with. */
function stripeSignature(payload: string, secret: string): string {
  const time = Math.floor(Date.now() / 1000);
  const signature = createHmac("sha256", secret)
    .update(`${time}.${payload}`)
    .digest("hex");
  return `t=${time},v1=${signature}`;
}

export const SAAS_CHECKS: Check[] = [
  {
    name: "saas: lets the owner alone create a plan, and shows it to anyone on the price list",
    async run(dashboard) {
      const create = { method: "POST", body: FREE_PLAN };
      const refused = await dashboard.as("viewer", PLANS, create);
      assert.equal(refused.status, 403);
      const created = await dashboard.as("owner", PLANS, create);
      assert.equal(created.status, 200);
      const { body } = await dashboard.call("/api/saas/pricing");
      const slugs = Pricing.parse(body).plans.map(({ slug }) => slug);
      assert.deepEqual(slugs, [FREE_PLAN.slug]);
    },
  },
  {
    name: "saas: opens a workspace for a customer who signs up, and lets them manage no other",
    async run(dashboard) {
      const email = "customer@elsewhere.test";
      const signUp = (password: string) =>
        dashboard.call("/api/saas/register", {
          method: "POST",
          body: {
            email,
            password,
            name: "Customer",
            workspaceName: "Elsewhere",
            hasAcceptedLegal: true,
            extras: {},
          },
        });
      assert.equal((await signUp("weak")).status, 400);
      const chosen = ["A-", dashboard.password].join("");
      assert.equal((await signUp(chosen)).status, 200);
      const session = await dashboard.logIn(email, chosen);
      const { access_token: token } = Tokens.parse(session.body);
      const mine = await dashboard.call("/api/saas/workspaces/mine", { token });
      assert.deepEqual(Workspaces.parse(mine.body), [
        { name: "Elsewhere", isOwner: true, status: "free" },
      ]);
      const plan = { method: "POST", token, body: FREE_PLAN };
      assert.equal((await dashboard.call(PLANS, plan)).status, 403);
    },
  },
  {
    name: "saas: accepts a Stripe event signed over its exact bytes, and no other",
    async run(dashboard, { stripeWebhookSecret }) {
      const payload =
        '{ "id":"evt_conformance",  "object":"event", "type":"product.created", "note":"café" }';
      const receive = async (body: string) => {
        const { status } = await dashboard.send("/api/saas/webhooks/stripe", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "stripe-signature": stripeSignature(payload, stripeWebhookSecret),
          },
          body,
        });
        return status;
      };
      assert.equal(await receive(payload), 200);
      assert.equal(await receive(JSON.stringify(JSON.parse(payload))), 400);
    },
  },
];
