import { format } from "node:util";
import type { ApplicationService } from "@adonisjs/core/types";
import type { ServerConfig } from "@adonisjs/core/types/http";
import {
  type HostedModules,
  type HostOptions,
  startModules,
} from "@antelopejs/host";

declare module "@adonisjs/core/types" {
  interface ContainerBindings {
    /** The DMS and its modules, once they are ready to serve. */
    dms: HostedModules;
  }
}

/** `config/dms.ts`: the modules to run, the origins browsers may call from and the applications beside this one. */
export type DmsConfig = Pick<HostOptions, "modules" | "cors" | "apps">;

/** The level a log entry of the DMS has here. Its information lines are details of this application: `LOG_LEVEL=debug` shows them. */
function levelName(levelId: number) {
  if (levelId >= 40) return "error";
  return levelId >= 30 ? "warn" : "debug";
}

/**
 * Runs the DMS as a library of this application. AdonisJS owns the process, the port and the
 * router. `dms_middleware` hands the DMS the requests it answers.
 */
export default class DmsProvider {
  private dms?: HostedModules;

  constructor(protected app: ApplicationService) {}

  /**
   * Starts the DMS with the server, the tests and the REPL. An Ace command, such as
   * `node ace list:routes`, runs without it: one that calls the DMS starts the modules itself.
   */
  async start() {
    if (this.app.getEnvironment() === "console") return;
    const logger = await this.app.container.make("logger");
    this.dms = await startModules({
      ...this.app.config.get<DmsConfig>("dms"),
      log: ({ levelId, channel, args }) =>
        logger[levelName(levelId)]({ channel }, format(...args)),
      runtime: {
        dev: this.app.inDev,
        env: this.app.nodeEnvironment,
        projectPath: this.app.makePath(),
      },
    });
    this.app.container.bindValue("dms", this.dms);
    this.answerBadUrls(this.dms);
  }

  /** AdonisJS refuses a malformed escape such as `%E9` before it looks for a route. The DMS reads it as sent. */
  private answerBadUrls(dms: HostedModules) {
    const http = this.app.config.get<ServerConfig>("app.http");
    const { onBadUrl } = http;
    http.onBadUrl = (request, response) =>
      dms.serves(request)
        ? void dms.serve(request, response)
        : onBadUrl(request, response);
  }

  /** Runs before AdonisJS closes its server, which waits for every connection: the realtime streams end only when the DMS stops. */
  async ready() {
    this.app.terminating(() => this.dms?.stop());
  }
}
