import "reflect-metadata";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { CorsConfig } from "@antelopejs/interface-api";
import type { Log } from "@antelopejs/interface-core/logging/listener";
import type { RuntimeInfo } from "@antelopejs/interface-core/runtime";
import { answerContract } from "./contract";
import { type ModuleEntries, ModuleSet } from "./modules/module-set";
import type { Apps } from "./pages/beside";
import { HttpRoutes } from "./routing/http-routes";
import { controllerOf } from "./routing/invoke-route";

export type { ModuleEntries, ModuleEntry } from "./modules/module-set";

export interface HostOptions {
  /** The modules to run, by package name. */
  modules: ModuleEntries;
  /** What `GetRuntimeInfo` tells them. `projectPath` is also where they are installed. */
  runtime: RuntimeInfo;
  cors?: CorsConfig;
  /** Applications in another language that run beside this server. `PROTOCOL.md` says how they and the DMS talk. */
  apps?: Apps;
  /** Receives what the modules log. `levelId` is an `interface-core` level: 40 is an error, 30 a warning, 20 information. */
  log: (entry: Log) => void;
}

/** AntelopeJS modules inside a server of another framework. The server hands them the requests; they open no port. */
export interface HostedModules {
  /** Whether one of them answers this address now. They add and remove addresses while they run. */
  serves(request: IncomingMessage): boolean;
  /** Answers a request whose body nobody has read. Never rejects. */
  serve(request: IncomingMessage, response: ServerResponse): Promise<void>;
  /** Lets the running requests end, then stops the modules, which ends the realtime streams. */
  stop(): Promise<void>;
}

/** Runs the modules in this process, and returns once they are ready to serve. */
export async function startModules(
  options: HostOptions,
): Promise<HostedModules> {
  const http = new HttpRoutes(options.cors ?? {});
  const modules = new ModuleSet(options.modules, options.runtime.projectPath);
  answerContract({
    routes: {
      register: (id, route) => http.table.register(id, route),
      unregister: (id) => http.table.unregister(id),
      controller: controllerOf,
    },
    cors: {
      read: () => http.cors,
      replace: (config) => {
        http.cors = config;
      },
    },
    runtime: options.runtime,
    log: options.log,
    modules,
  });
  await modules.start();
  if (options.apps) {
    const { serveApps } = await import("./pages/beside");
    serveApps(options.apps);
  }
  return {
    serves: (request) => http.serves(request),
    serve: (request, response) => http.serve(request, response),
    async stop() {
      await modules.stop(http.close());
      http.abort();
    },
  };
}
