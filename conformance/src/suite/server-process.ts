import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { type AddressInfo, createServer, type Server } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

const START_TIMEOUT_MS = 60_000;
const POLL_MS = 200;
const OUTPUT_KEPT = 20_000;

const isInternet = (
  address: AddressInfo | string | null,
): address is AddressInfo => typeof address === "object" && address !== null;

export function addressPort(server: Server): number {
  const address = server.address();
  if (!isInternet(address)) throw new Error("The server has no port");
  return address.port;
}

export async function freePort(): Promise<number> {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = addressPort(server);
  server.close();
  return port;
}

/** A server in a process of its own. */
export class ServerProcess {
  readonly child: ChildProcess;
  private output = "";

  constructor(
    [command = process.execPath, ...args]: string[],
    options: { cwd: string; env: NodeJS.ProcessEnv },
  ) {
    this.child = spawn(command, args, {
      ...options,
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    });
    for (const stream of [this.child.stdout, this.child.stderr])
      stream?.on("data", (chunk: Buffer) => {
        this.output = (this.output + chunk.toString()).slice(-OUTPUT_KEPT);
      });
  }

  /** Returns once `url` answers with a success. */
  async untilServing(url: string): Promise<void> {
    const deadline = Date.now() + START_TIMEOUT_MS;
    while (Date.now() < deadline && this.child.exitCode === null) {
      const answer = await fetch(url).catch(() => undefined);
      if (answer?.ok) return;
      await sleep(POLL_MS);
    }
    throw new Error(`Nothing answers ${url}:\n${this.output}`);
  }

  /** Sends `signal` and returns once it has gone. `ajs dms start` needs `SIGTERM`, to end the server it started. */
  async end(signal: "SIGTERM" | "SIGKILL"): Promise<void> {
    if (this.child.exitCode !== null || this.child.signalCode !== null) return;
    const hasExited = once(this.child, "exit");
    this.child.kill(signal);
    await hasExited;
  }
}
