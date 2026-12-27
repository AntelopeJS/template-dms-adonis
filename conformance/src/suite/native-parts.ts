import { cpSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Client } from "pg";
import { NORTH } from "../page/seed";
import type { PlantedEdit } from "./loader";
import { ServerProcess } from "./server-process";

const NATIVE = path.join(__dirname, "../../../native");
const POSTGRES_URL =
  process.env.POSTGRES_URL ?? "postgres://postgres:postgres@127.0.0.1:5432";

/** A session of the application's own, for the list it writes by hand: what the speed of the page is measured against. */
const APPLICATION_SESSION = "bench-session";

/** The 10 seconds `dms_native` keeps an access, and a little more. `DMS_KEEPS_ACCESS_FOR=10` has AdonisJS and NestJS do the same. */
export const KEEPS_ACCESS_MS = 10_500;

async function onPostgres(database: string, statements: string[]) {
  const client = new Client(`${POSTGRES_URL}/${database}`);
  await client.connect();
  try {
    for (const statement of statements) await client.query(statement);
  } finally {
    await client.end();
  }
}

/** The database of an application: the same table and rows for every language. Returns its address. */
export async function createVehicles(database: string): Promise<string> {
  await onPostgres("postgres", [`CREATE DATABASE ${database}`]);
  await onPostgres(database, [
    `CREATE TABLE vehicles (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      workspace_id text NOT NULL,
      name text NOT NULL,
      plate text NOT NULL,
      kilometres integer NOT NULL,
      status text NOT NULL
    )`,
    `INSERT INTO vehicles (workspace_id, name, plate, kilometres, status) VALUES
      ('default', 'Van 12', '1-ABC-234', 93000, 'available'),
      ('default', 'Truck 3', '1-DEF-567', 171000, 'workshop'),
      ('default', 'Van 7', '2-GHI-890', 50500, 'available'),
      ('${NORTH}', 'Van 40', '3-JKL-123', 1200, 'available')`,
    "CREATE TABLE app_sessions (token text PRIMARY KEY, workspace_id text NOT NULL)",
    `INSERT INTO app_sessions VALUES ('${APPLICATION_SESSION}', 'default')`,
  ]);
  return `${POSTGRES_URL}/${database}`;
}

export const dropVehicles = (database: string) =>
  onPostgres("postgres", [`DROP DATABASE ${database} WITH (FORCE)`]);

/** A copy of the Python package in `folder` that holds the planted bug. */
function plantPython(folder: string, { file, find, replace }: PlantedEdit) {
  cpSync(path.join(NATIVE, "python/dms_native"), `${folder}/dms_native`, {
    recursive: true,
  });
  cpSync(path.join(NATIVE, "examples/python/main.py"), `${folder}/main.py`);
  const planted = path.join(folder, file);
  const pieces = readFileSync(planted, "utf8").split(find);
  if (pieces.length !== 2)
    throw new Error(
      `${file} holds the planted text ${pieces.length - 1} times`,
    );
  writeFileSync(planted, pieces.join(replace));
}

/** Starts the FastAPI application in front of the DMS. */
export function startPython(
  port: number,
  env: NodeJS.ProcessEnv,
  folder: string,
  plant?: PlantedEdit,
): ServerProcess {
  const planted = plant?.file.endsWith(".py") ? plant : undefined;
  if (planted) plantPython(folder, planted);
  return new ServerProcess(
    [
      path.join(NATIVE, "python/.venv/bin/python"),
      "-m",
      "uvicorn",
      "main:app",
      `--port=${port}`,
      `--app-dir=${planted ? folder : path.join(NATIVE, "examples/python")}`,
      "--log-level=warning",
    ],
    {
      cwd: NATIVE,
      env: {
        ...env,
        PYTHONPATH: planted ? folder : path.join(NATIVE, "python"),
      },
    },
  );
}
