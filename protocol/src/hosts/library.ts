import "reflect-metadata";
import { createServer, type ServerResponse } from "node:http";
import * as interfaceApi from "@antelopejs/interface-api";
import * as runtime from "@antelopejs/interface-core/runtime";
import * as moduleManagement from "@antelopejs/interface-core/modules";
import * as authJwt from "@antelopejs/auth-jwt";
import * as dms from "@antelopejs/dms";
import * as eventStore from "@antelopejs/event-store-database";
import * as fileStorage from "@antelopejs/file-storage-local";
import * as mongodb from "@antelopejs/mongodb";
import * as nodemailer from "@antelopejs/nodemailer";
import * as pages from "../index";
import { provide } from "../slice/providers";
import { RouteTable } from "../slice/routes";
import { readEnvironment } from "./environment";

function write(response: ServerResponse, result: interfaceApi.HTTPResult) {
  response.writeHead(result.getStatus(), {
    ...result.getHeaders(),
    "content-type": result.getContentType(),
  });
  if (result.isStream()) result.getWriteStream().pipe(response);
  else response.end(result.getBody());
}

/**
 * The published DMS, whole, in a process with neither `@antelopejs/core` nor
 * `@antelopejs/api`: this function answers what the two would, then starts each
 * module by its own `construct` and `start`. The module store is the part left
 * out: it installs and reloads modules through the runtime, so it answers 501.
 */
async function main(): Promise<void> {
  const env = readEnvironment();
  const routes = new RouteTable();
  provide("interface-api", interfaceApi, {
    routesProxy: {
      register: (id: string, route: interfaceApi.RouteHandler) =>
        routes.register(id, route),
      unregister: (id: string) => routes.unregister(id),
    },
    GetControllerInstance: (
      controller: interfaceApi.ControllerClass,
      context: interfaceApi.RequestContext,
    ) => routes.controller(controller, context),
    GetCorsConfig: async () => ({ allowedOrigins: [env.DMS_CLIENT_BASE_URL] }),
  });
  provide("runtime", runtime, {
    GetRuntimeInfo: async () => ({
      dev: false,
      projectPath: process.cwd(),
      env: "production",
    }),
  });
  provide("modules", moduleManagement);

  await mongodb.construct({
    url: env.MONGODB_URL,
    database: env.MONGODB_DATABASE,
  });
  eventStore.construct({});
  await authJwt.construct({ secret: env.DMS_JWT_SECRET });
  await fileStorage.construct({
    storagePath: ".antelope/file-storage",
    baseUrl: env.DMS_API_BASE_URL,
  });
  await nodemailer.construct({ ethereal: true });
  await dms.construct({
    homepage: "/fleet/vehicles",
    apiBaseUrl: env.DMS_API_BASE_URL,
    clientBaseUrl: env.DMS_CLIENT_BASE_URL,
    auth: { ...dms.getAuthConfig(), jwtSecret: env.DMS_JWT_SECRET },
    htmlRender: {
      ...dms.getHtmlRenderConfig(),
      serviceSecret: env.DMS_HTML_RENDER_SECRET,
    },
    frontend: { bootstrapSecret: env.DMS_BOOTSTRAP_SECRET },
  });
  pages.construct();
  for (const module of [mongodb, eventStore, fileStorage, nodemailer, dms])
    await module.start();
  moduleManagement.Events.ModulesStarted.emit();

  createServer((request, response) => {
    void routes
      .handle({ request, response })
      .then((result) => write(response, result));
  }).listen(env.DMS_API_PORT, "127.0.0.1");
}

void main();
