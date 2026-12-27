import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseEnv } from "node:util";
import { type Db, MongoClient } from "mongodb";
import { z } from "zod";
import { PASSWORD_VARIABLE } from "../page/seed";
import { Dashboard } from "./dashboard";
import { Inbox } from "./inbox";
import {
  createVehicles,
  dropVehicles,
  KEEPS_ACCESS_MS,
  startPython,
} from "./native-parts";
import { PLANT_VARIABLE, type PlantedEdit } from "./loader";
import { freePort, ServerProcess } from "./server-process";

/** The hosts that run without AntelopeJS. The suite compares each with it. */
export const FRAMEWORKS = ["adonis", "nest"] as const;
export const HOSTS = ["antelope", ...FRAMEWORKS] as const;
/** Applications whose page is written in their own framework, with their own database: `native/examples`. */
export const NATIVE_HOSTS = [
  "native-adonis",
  "native-nest",
  "native-python",
] as const;
export type NativeHostName = (typeof NATIVE_HOSTS)[number];
export type HostName = (typeof HOSTS)[number] | NativeHostName;

const PACKAGE = path.join(__dirname, "../..");
const ROOT = path.join(PACKAGE, "..");
const LOADER = path.join(__dirname, "loader.js");
const NATIVE = path.join(ROOT, "native");
const AJS = path.join(PACKAGE, "node_modules/.bin/ajs");
const COMMANDS: Record<HostName, string[]> = {
  antelope: [path.join(__dirname, "../hosts/antelope.js")],
  adonis: [
    "--import",
    "@poppinss/ts-exec",
    path.join(ROOT, "bin/conformance.ts"),
  ],
  nest: [path.join(__dirname, "../hosts/nest.js")],
  "native-adonis": [
    "--import",
    "@poppinss/ts-exec",
    path.join(NATIVE, "examples/adonis/bin/server.ts"),
  ],
  "native-nest": [path.join(NATIVE, "dist/examples/nest/main.js")],
  /** The DMS on its own: `python.ts` starts the application in front of it. */
  "native-python": [path.join(NATIVE, "dist/examples/beside/server.js")],
};

const isNative = (name: HostName): name is NativeHostName =>
  name.startsWith("native-");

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
  /** Stops the DMS and leaves the application running, where they are two processes. */
  stopDms?(): Promise<void>;
  startDms?(): Promise<void>;
  /** Signs everyone out as another server would: this one sees no write. */
  signOutElsewhere(): Promise<void>;
  /** Starts the built dashboard in front of it, for a browser, and returns its address. */
  openDashboard(protocolVersion?: string): Promise<string>;
  /** Asks it to stop, and returns the steps its module went through until the process ended. */
  terminate(): Promise<string[]>;
  /** Ends it at once and drops its database. Throws when it never loaded the file of its plant: AdonisJS loads a controller on its first request, so only the end of a test can tell. */
  stop(): Promise<void>;
}

async function inDatabase(
  name: string,
  work: (database: Db) => Promise<void>,
): Promise<void> {
  const client = new MongoClient(MONGODB_URL);
  try {
    await work(client.db(name));
  } finally {
    await client.close();
  }
}

const dropDatabase = (name: string) =>
  inDatabase(name, async (database) => {
    await database.dropDatabase();
  });

const signOutEveryone = (name: string) =>
  inDatabase(name, async (database) => {
    const tables = await database.listCollections().toArray();
    const sessions = tables.find((table) => table.name.endsWith("__sessions"));
    if (!sessions) throw new Error(`${name} has no sessions`);
    await database.collection(sessions.name).deleteMany({});
  });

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
  const database = `dms_conformance_${name.replace("-", "_")}_${port}`;
  const password = secret();
  const packages = new Set<string>();
  const steps: string[] = [];
  const isBeside = name === "native-python";
  const dmsPort = isBeside ? await freePort() : port;
  let isPlanted = plant?.file.endsWith(".py") ?? false;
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
    ...(isNative(name) && { DATABASE_URL: await createVehicles(database) }),
    ...(isBeside && {
      DMS_PORT: String(dmsPort),
      DMS_URL: localUrl(dmsPort),
      DMS_APP_KEY: secret(),
      DMS_APP_URL: localUrl(port),
    }),
    ...(plant && !isPlanted && { [PLANT_VARIABLE]: JSON.stringify(plant) }),
  };
  const host = new ServerProcess(
    [process.execPath, "--require", LOADER, ...COMMANDS[name]],
    { cwd: ROOT, env },
  );
  let dms = host;
  const fronts: ServerProcess[] = [];
  host.child.on("message", (message) => {
    const { data } = Message.safeParse(message);
    if (data?.loadedPackage) packages.add(data.loadedPackage);
    if (data?.planted) isPlanted = true;
    if (data?.step) steps.push(data.step);
  });
  const stop = async () => {
    await Promise.all(fronts.map((front) => front.end("SIGTERM")));
    await application?.end("SIGKILL");
    await dms.end("SIGKILL");
    inbox.close();
    await rm(files, { recursive: true });
    await dropDatabase(database);
    if (isNative(name)) await dropVehicles(database);
  };
  let application: ServerProcess | undefined;
  try {
    await host.untilServing(`${localUrl(dmsPort)}/dms/protocol`);
    if (isBeside) {
      application = startPython(port, env, files, plant);
      await application.untilServing(`${localUrl(port)}/own/ready`);
    }
  } catch (error) {
    await stop();
    throw error;
  }
  return {
    dashboard: new Dashboard(
      localUrl(port),
      password,
      env.DMS_CLIENT_BASE_URL,
      isBeside ? KEEPS_ACCESS_MS : 0,
    ),
    outside: { inbox, stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET },
    packages,
    ...(isBeside && {
      stopDms: () => dms.end("SIGKILL"),
      async startDms() {
        dms = new ServerProcess([process.execPath, ...COMMANDS[name]], {
          cwd: ROOT,
          env,
        });
        await dms.untilServing(`${localUrl(dmsPort)}/dms/protocol`);
      },
    }),
    signOutElsewhere: () => signOutEveryone(database),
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
    async stop() {
      await stop();
      if (plant && !isPlanted)
        throw new Error(`The host never loaded ${plant.file}`);
    },
  };
}
