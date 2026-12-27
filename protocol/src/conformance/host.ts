import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseEnv } from "node:util";
import { MongoClient } from "mongodb";
import { z } from "zod";
import { PLANT_VARIABLE, type PlantedEdit } from "./loader";

export const HOSTS = ["antelope", "adonis", "library"] as const;
export type HostName = (typeof HOSTS)[number];

const ROOT = path.join(__dirname, "../../..");
const LOADER = path.join(__dirname, "loader.js");
const COMMANDS: Record<HostName, string[]> = {
  antelope: [path.join(__dirname, "../hosts/antelope.js")],
  library: [path.join(__dirname, "../hosts/library.js")],
  adonis: ["--import", "@poppinss/ts-exec", path.join(ROOT, "bin/protocol.ts")],
};

const MONGODB_URL = process.env.MONGODB_URL ?? "mongodb://localhost:27017";
const START_TIMEOUT_MS = 60_000;
const POLL_MS = 200;
const OUTPUT_KEPT = 4000;

const LoaderMessage = z.object({
  loadedPackage: z.string().optional(),
  planted: z.string().optional(),
});

/** A host running in a process of its own, on a database of its own. */
export interface RunningHost {
  url: string;
  /** Every package the process has loaded so far, as its loader hook saw them. */
  packages: ReadonlySet<string>;
  stop(): Promise<void>;
}

const isInternet = (
  address: AddressInfo | string | null,
): address is AddressInfo => typeof address === "object" && address !== null;

async function freePort(): Promise<number> {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  server.close();
  if (!isInternet(address)) throw new Error("No free port");
  return address.port;
}

async function dropDatabase(name: string): Promise<void> {
  const client = new MongoClient(MONGODB_URL);
  try {
    await client.db(name).dropDatabase();
  } finally {
    await client.close();
  }
}

function environment(port: number, database: string, plant?: PlantedEdit) {
  const secret = () => randomBytes(32).toString("hex");
  const example = readFileSync(path.join(ROOT, ".env.example"), "utf8");
  const url = `http://127.0.0.1:${port}`;
  return {
    ...process.env,
    ...parseEnv(example),
    NODE_ENV: "production",
    LOG_LEVEL: "error",
    HOST: "127.0.0.1",
    PORT: String(port),
    APP_KEY: secret(),
    MONGODB_URL,
    MONGODB_DATABASE: database,
    DMS_API_HOST: "127.0.0.1",
    DMS_API_PORT: String(port),
    DMS_API_BASE_URL: url,
    DMS_CLIENT_BASE_URL: url,
    DMS_JWT_SECRET: secret(),
    DMS_HTML_RENDER_SECRET: secret(),
    DMS_BOOTSTRAP_SECRET: secret(),
    ...(plant && { [PLANT_VARIABLE]: JSON.stringify(plant) }),
  };
}

async function untilServing(
  url: string,
  child: ChildProcess,
  output: () => string,
): Promise<void> {
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline && child.exitCode === null) {
    const answer = await fetch(`${url}/dms/protocol`).catch(() => undefined);
    if (answer?.ok) return;
    await sleep(POLL_MS);
  }
  throw new Error(`The host did not start:\n${output()}`);
}

export async function startHost(
  name: HostName,
  plant?: PlantedEdit,
): Promise<RunningHost> {
  const port = await freePort();
  const database = `dms_conformance_${name}_${port}`;
  const packages = new Set<string>();
  let isPlanted = false;
  let output = "";
  const child = spawn(
    process.execPath,
    ["--require", LOADER, ...COMMANDS[name]],
    {
      cwd: ROOT,
      env: environment(port, database, plant),
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    },
  );
  for (const stream of [child.stdout, child.stderr])
    stream?.on("data", (chunk: Buffer) => {
      output = (output + chunk.toString()).slice(-OUTPUT_KEPT);
    });
  child.on("message", (message) => {
    const { data } = LoaderMessage.safeParse(message);
    if (data?.loadedPackage) packages.add(data.loadedPackage);
    if (data?.planted) isPlanted = true;
  });
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
      await once(child, "exit");
    }
    await dropDatabase(database);
  };
  const url = `http://127.0.0.1:${port}`;
  try {
    await untilServing(url, child, () => output);
    if (plant && !isPlanted)
      throw new Error(`The host never loaded ${plant.file}`);
  } catch (error) {
    await stop();
    throw error;
  }
  return { url, packages, stop };
}
