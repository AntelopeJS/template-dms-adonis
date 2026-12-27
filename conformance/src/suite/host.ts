import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseEnv } from "node:util";
import { MongoClient } from "mongodb";
import { z } from "zod";
import { PASSWORD_VARIABLE } from "../page/seed";
import { Dashboard } from "./dashboard";
import { Inbox } from "./inbox";
import { PLANT_VARIABLE, type PlantedEdit } from "./loader";
import { freePort, ServerProcess } from "./server-process";

/** The hosts that run without AntelopeJS. The suite compares each with it. */
export const FRAMEWORKS = ["adonis", "nest"] as const;
export const HOSTS = ["antelope", ...FRAMEWORKS] as const;
export type HostName = (typeof HOSTS)[number];

const PACKAGE = path.join(__dirname, "../..");
const ROOT = path.join(PACKAGE, "..");
const LOADER = path.join(__dirname, "loader.js");
const AJS = path.join(PACKAGE, "node_modules/.bin/ajs");
const COMMANDS: Record<HostName, string[]> = {
  antelope: [path.join(__dirname, "../hosts/antelope.js")],
  adonis: [
    "--import",
    "@poppinss/ts-exec",
    path.join(ROOT, "bin/conformance.ts"),
  ],
  nest: [path.join(__dirname, "../hosts/nest.js")],
};

const MONGODB_URL = process.env.MONGODB_URL ?? "mongodb://localhost:27017";
/** More than the 5 s a host gives its modules to finish. */
const STOP_TIMEOUT_MS = 12_000;

const Message = z.object({
  loadedPackage: z.string().optional(),
  planted: z.string().optional(),
  step: z.string().optional(),
});

/** What a module of the host exchanges with, besides the dashboard. */
export interface Outside {
  /** Where every mail it sends arrives. */
  inbox: Inbox;
  /** What Stripe signs its events with. */
  stripeWebhookSecret: string;
}

/** A host running in a process of its own, on a database of its own. */
export interface RunningHost {
  dashboard: Dashboard;
  outside: Outside;
  /** Every package the process has loaded so far, as its loader hook saw them. */
  packages: ReadonlySet<string>;
  /** Starts the built dashboard in front of it, for a browser, and returns its address. */
  openDashboard(protocolVersion?: string): Promise<string>;
  /** Asks it to stop, and returns the steps its module went through until the process ended. */
  terminate(): Promise<string[]>;
  /** Ends it at once and drops its database. */
  stop(): Promise<void>;
}

async function dropDatabase(name: string): Promise<void> {
  const client = new MongoClient(MONGODB_URL);
  try {
    await client.db(name).dropDatabase();
  } finally {
    await client.close();
  }
}

const secret = () => randomBytes(32).toString("hex");
const localUrl = (port: number) => `http://127.0.0.1:${port}`;

function environment(port: number, dashboardUrl: string) {
  const example = readFileSync(path.join(ROOT, ".env.example"), "utf8");
  return {
    ...process.env,
    ...parseEnv(example),
    NODE_ENV: "production",
    LOG_LEVEL: "error",
    HOST: "127.0.0.1",
    PORT: String(port),
    APP_KEY: secret(),
    MONGODB_URL,
    DMS_API_BASE_URL: localUrl(port),
    DMS_CLIENT_BASE_URL: dashboardUrl,
    DMS_JWT_SECRET: secret(),
    DMS_HTML_RENDER_SECRET: secret(),
    DMS_BOOTSTRAP_SECRET: secret(),
    DMS_SESSION_SECRET: secret(),
    STRIPE_SECRET_KEY: `sk_test_${secret()}`,
    STRIPE_WEBHOOK_SECRET: `whsec_${secret()}`,
  };
}

export async function startHost(
  name: HostName,
  plant?: PlantedEdit,
): Promise<RunningHost> {
  const port = await freePort();
  const dashboardPort = await freePort();
  const database = `dms_conformance_${name}_${port}`;
  const password = secret();
  const packages = new Set<string>();
  const steps: string[] = [];
  let isPlanted = false;
  const inbox = new Inbox();
  const files = await mkdtemp(path.join(tmpdir(), "dms-conformance-"));
  const env = {
    ...environment(port, localUrl(dashboardPort)),
    MONGODB_DATABASE: database,
    [PASSWORD_VARIABLE]: password,
    SMTP_PORT: String(await inbox.open()),
    CONFORMANCE_TRANSLATIONS: path.join(files, "translations"),
    FILE_STORAGE_PATH: path.join(files, "uploads"),
    CONFORMANCE_FILES_URL: localUrl(port),
    ...(plant && { [PLANT_VARIABLE]: JSON.stringify(plant) }),
  };
  const host = new ServerProcess(
    [process.execPath, "--require", LOADER, ...COMMANDS[name]],
    { cwd: ROOT, env },
  );
  const fronts: ServerProcess[] = [];
  host.child.on("message", (message) => {
    const { data } = Message.safeParse(message);
    if (data?.loadedPackage) packages.add(data.loadedPackage);
    if (data?.planted) isPlanted = true;
    if (data?.step) steps.push(data.step);
  });
  const stop = async () => {
    await Promise.all(fronts.map((front) => front.end("SIGTERM")));
    await host.end("SIGKILL");
    inbox.close();
    await rm(files, { recursive: true });
    await dropDatabase(database);
  };
  try {
    await host.untilServing(`${localUrl(port)}/dms/protocol`);
    if (plant && !isPlanted)
      throw new Error(`The host never loaded ${plant.file}`);
  } catch (error) {
    await stop();
    throw error;
  }
  return {
    dashboard: new Dashboard(localUrl(port), password, env.DMS_CLIENT_BASE_URL),
    outside: { inbox, stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET },
    packages,
    async openDashboard(protocolVersion) {
      const onPort = protocolVersion ? await freePort() : dashboardPort;
      const front = new ServerProcess(
        [AJS, "dms", "start", "-p", String(onPort)],
        {
          cwd: PACKAGE,
          env: { ...env, DMS_DASHBOARD_PROTOCOL: protocolVersion },
        },
      );
      fronts.push(front);
      await front.untilServing(localUrl(onPort));
      return localUrl(onPort);
    },
    async terminate() {
      host.child.kill("SIGTERM");
      const signal = AbortSignal.timeout(STOP_TIMEOUT_MS);
      await once(host.child, "exit", { signal });
      return steps;
    },
    stop,
  };
}
