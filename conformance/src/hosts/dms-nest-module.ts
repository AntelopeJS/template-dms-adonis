import type { IncomingMessage, ServerResponse } from "node:http";
import { format } from "node:util";
import {
  type BeforeApplicationShutdown,
  type DynamicModule,
  Inject,
  Logger,
  Module,
} from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import type { Express } from "express";
import {
  type HostedModules,
  type HostOptions,
  startModules,
} from "@antelopejs/host";

const DMS = Symbol("DMS");

const LEVELS = { warning: 30, error: 40 };

/** The level an entry of the DMS has in the logger of NestJS. */
function levelName(levelId: number) {
  if (levelId >= LEVELS.error) return "error";
  return levelId >= LEVELS.warning ? "warn" : "debug";
}

type Layer = Express["router"]["stack"][number];

/** Express matches a path with this method, which its types leave out. */
const isMatcher = (
  layer: Layer,
): layer is Layer & { match(path: string): object | false } =>
  "match" in layer && typeof layer.match === "function";

/** Whether a controller of the application answers this request. It wins over the DMS. */
function isOwnRoute(express: Express, method: string, path: string): boolean {
  return express.router.stack.some(
    (layer) =>
      layer.route?.stack.some((handler) => handler.method === method) &&
      isMatcher(layer) &&
      layer.match(path) !== false,
  );
}

async function startDms(
  { httpAdapter }: HttpAdapterHost,
  options: Omit<HostOptions, "log">,
): Promise<HostedModules> {
  const logger = new Logger("DMS");
  const dms = await startModules({
    ...options,
    log: ({ levelId, channel, args }) =>
      logger[levelName(levelId)](`${channel} ${format(...args)}`),
  });
  const express: Express = httpAdapter.getInstance();
  httpAdapter.use(
    (
      request: IncomingMessage & { path: string },
      response: ServerResponse,
      next: () => void,
    ) => {
      const method = request.method?.toLowerCase() ?? "get";
      if (!dms.serves(request) || isOwnRoute(express, method, request.path))
        next();
      else void dms.serve(request, response);
    },
  );
  return dms;
}

/**
 * Runs the DMS as a module of a NestJS application on Express. NestJS builds its
 * providers before it installs its body parser, so the DMS reads each body itself.
 */
@Module({})
export class DmsNestModule implements BeforeApplicationShutdown {
  constructor(@Inject(DMS) private readonly dms: HostedModules) {}

  static forRoot(options: Omit<HostOptions, "log">): DynamicModule {
    return {
      module: DmsNestModule,
      providers: [
        {
          provide: DMS,
          inject: [HttpAdapterHost],
          useFactory: (host: HttpAdapterHost) => startDms(host, options),
        },
      ],
    };
  }

  /** NestJS closes its server after this hook, and a realtime stream ends only when the DMS stops. */
  beforeApplicationShutdown(): Promise<void> {
    return this.dms.stop();
  }
}
