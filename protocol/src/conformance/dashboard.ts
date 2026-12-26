import { z } from "zod";
import { DEMO_ACCOUNTS, DEMO_PASSWORD } from "../page/seed";

export type Who = keyof typeof DEMO_ACCOUNTS | "nobody";

const Tokens = z.object({
  access_token: z.string(),
  refresh_token: z.string(),
});
export type Tokens = z.infer<typeof Tokens>;

const Vehicle = z.object({
  _id: z.string(),
  name: z.string(),
  plate: z.string(),
  kilometres: z.number(),
  status: z.string(),
});
export type Vehicle = z.infer<typeof Vehicle>;
export type VehicleEdit = Partial<Vehicle>;

const VehicleList = z.object({ results: z.array(Vehicle), total: z.number() });

const MenuEntry = z.looseObject({
  fullId: z.string(),
  displayName: z.string(),
  hasAccess: z.boolean(),
});

const MenuNode = z.looseObject({
  hasAccess: z.boolean(),
  childrenOrders: z.array(z.string()),
  get children() {
    return z.record(z.string(), MenuNode);
  },
});

const SiteLayout = z.object({
  siteLayout: z.object({ pages: z.record(z.string(), MenuEntry) }),
  siteLayoutTree: MenuNode,
});

const Page = z.object({
  route: MenuEntry,
  layout: z.object({
    components: z.record(
      z.string(),
      z.object({
        componentName: z.string(),
        options: z.looseObject({
          columns: z.array(z.looseObject({ id: z.string() })),
          rowActions: z.record(z.string(), z.unknown()),
        }),
      }),
    ),
  }),
});

export interface Answer {
  status: number;
  body: unknown;
}

interface Call {
  method?: string;
  token?: string;
  body?: unknown;
  headers?: Record<string, string>;
}

export const TABLE_API = "/api/fleet/vehicles";
export const PAGE_SLUG = "/fleet/vehicles";

/** The calls the dashboard makes, against any server that claims to speak the protocol. */
export class Dashboard {
  private readonly sessions = new Map<Who, Promise<Tokens>>();

  constructor(private readonly url: string) {}

  async call(path: string, options: Call = {}): Promise<Answer> {
    const { method = "GET", token, body, headers } = options;
    const answer = await fetch(this.url + path, {
      method,
      headers: {
        "content-type": "application/json",
        ...(token && { authorization: `Bearer ${token}` }),
        ...headers,
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const text = await answer.text();
    const isJson = answer.headers.get("content-type")?.includes("json");
    const parsed: unknown = isJson ? JSON.parse(text) : text;
    return { status: answer.status, body: parsed };
  }

  logIn(email: string, password: string): Promise<Answer> {
    return this.call("/api/auth/login", {
      method: "POST",
      body: { email, password },
    });
  }

  /** A session of its own, for a check that ends it. */
  async signIn(who: Exclude<Who, "nobody">): Promise<Tokens> {
    const { body } = await this.logIn(DEMO_ACCOUNTS[who].email, DEMO_PASSWORD);
    return Tokens.parse(body);
  }

  async as(who: Who, path: string, options: Call = {}): Promise<Answer> {
    if (who === "nobody") return this.call(path, options);
    const session = this.sessions.get(who) ?? this.signIn(who);
    this.sessions.set(who, session);
    const { access_token: token } = await session;
    return this.call(path, { ...options, token });
  }

  async siteLayout(who: Who) {
    return SiteLayout.parse((await this.as(who, "/dms/sitelayout")).body);
  }

  async page(who: Who) {
    const path = `/dms/page?path=${PAGE_SLUG}&shared=false`;
    return Page.parse((await this.as(who, path)).body);
  }

  async vehicles(query = "sortKey=name") {
    const { body } = await this.as("viewer", `${TABLE_API}/list?${query}`);
    return VehicleList.parse(body);
  }

  edit(who: Who, id: string, body: VehicleEdit, headers?: Call["headers"]) {
    const path = `${TABLE_API}/edit?id=${id}`;
    return this.as(who, path, { method: "PUT", body, headers });
  }
}
