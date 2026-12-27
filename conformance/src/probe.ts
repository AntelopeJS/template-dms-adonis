import {
  Context,
  Controller,
  Delete,
  Get,
  HandlerPriority,
  HTTPResult,
  JSONBody,
  Monitor,
  Parameter,
  Post,
  Postfix,
  Prefix,
  Put,
  RawBody,
  RegisterRoute,
  type RequestContext,
  routesProxy,
  WriteStream,
} from "@antelopejs/interface-api";
import {
  GetInterfaceInstances,
  GetResponsibleModule,
} from "@antelopejs/interface-core";
import {
  Events,
  GetModuleInfo,
  ListModules,
  LoadModule,
} from "@antelopejs/interface-core/modules";
import { GetRuntimeInfo } from "@antelopejs/interface-core/runtime";
import { ListAuditEvents } from "@antelopejs/interface-dms/audit-trail";
import { GetModel } from "@antelopejs/interface-database-decorators";
import {
  AuthOwnerOnly,
  issueMemberToken,
} from "@antelopejs/interface-dms/auth";
import { RoleModel } from "@antelopejs/interface-dms/db";
import type { PassThrough } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";

const Session = z.object({
  userId: z.string(),
  tenantId: z.string(),
  sessionId: z.string(),
});
const Role = z.object({ name: z.string(), permissions: z.array(z.string()) });

/** Long enough for a shutdown to begin while the route runs. */
const SLOW_MS = 1500;

/** What this module saw of the host's life, in order. */
export const lifecycle: string[] = [];

const OWN_MODULE = GetResponsibleModule() ?? "none";
let monitored: string[] = [];
const provided = { database: false, redis: false };

const hasProvider = (name: string) =>
  GetInterfaceInstances(`@antelopejs/interface-${name}`).length > 0;

/** Follows the events a host emits. `index.ts` adds the module's own steps. */
export function watchLifecycle(): void {
  Events.ModulesStarted.register(() => void lifecycle.push("ModulesStarted"));
  provided.database = hasProvider("database");
  provided.redis = hasProvider("redis");
}

/** Guarded on its class, as every route of the automation, database and translation consoles is. */
@AuthOwnerOnly()
export class OwnerProbe extends Controller("/probe/owner") {
  @Get("/route")
  route() {
    return { isOwner: true };
  }

  @Post("/body")
  body(@JSONBody() body: unknown) {
    return { body };
  }
}

/** The address `/hook` opens and closes, the way an automation does with its webhook. */
let hook: string | undefined;

function openHook(): void {
  hook = String(
    RegisterRoute({
      mode: "handler",
      method: "post",
      location: "/hooks/probe",
      controller: Probe,
      properties: {},
      parameters: [],
      callback: () => ({ isReceived: true }),
    }),
  );
}

/**
 * Routes that answer with what they were given, so the suite can compare how
 * the hosts read the same request. No page of the DMS shows it.
 */
export class Probe extends Controller("/probe") {
  @Get("/parameter/:value")
  parameter(@Parameter("value") value: string) {
    return { value };
  }

  @Get("/rest/::path/end")
  restBefore(@Parameter("path") path: string) {
    return { before: path };
  }

  @Get("/rest/::path")
  rest(@Parameter("path") path: string) {
    return { path };
  }

  @Get("/file/:name.json")
  file(@Parameter("name") name: string) {
    return { name };
  }

  @Get("/order/:any")
  named() {
    return { route: "named" };
  }

  @Get("/order/fixed")
  fixed() {
    return { route: "fixed" };
  }

  @Put("/body")
  body(@RawBody() body: Buffer) {
    return { bytes: body.toString("base64") };
  }

  @Post("/json")
  json(@JSONBody() body: unknown) {
    return { isRead: body !== undefined };
  }

  @Get("/thrown/:kind")
  thrown(@Parameter("kind") kind: string) {
    if (kind === "result") throw new HTTPResult(409, { code: "taken" });
    throw new Error("it broke");
  }

  @Get("/stream")
  stream(@WriteStream("text/event-stream") stream: PassThrough) {
    stream.write("data: open\n\n");
  }

  @Get("/slow")
  async slow() {
    await sleep(SLOW_MS);
    return { isFinished: true };
  }

  @Put("/hook")
  open() {
    openHook();
    return { isOpen: true };
  }

  @Delete("/hook")
  close() {
    if (hook !== undefined) routesProxy.unregister(hook);
    return { isOpen: false };
  }

  @Get("/around/stopped")
  stopped() {
    return { reached: true };
  }

  @Get("/around/passed")
  passed(@Context() { response }: RequestContext) {
    response.addHeader("x-handler", "ran");
    return { reached: true };
  }

  @Prefix("get", "/around/stopped", HandlerPriority.HIGH)
  stop() {
    return new HTTPResult(403, { by: "prefix" });
  }

  @Prefix("get", "/around", HandlerPriority.LOW)
  before(@Context() { response }: RequestContext) {
    response.addHeader("x-prefix", "ran");
  }

  @Postfix("get", "/around")
  after(@Context() { response }: RequestContext) {
    response.addHeader("x-postfix", `after ${response.getStatus()}`);
  }

  @Monitor("any", "/")
  watch(@Context() { url, response, matchedRoute }: RequestContext) {
    const route = matchedRoute?.handler.location ?? "none";
    monitored.push(`${url.pathname} ${response.getStatus()} ${route}`);
    monitored = monitored.slice(-20);
    response.setStatus(500);
  }

  @Get("/monitored")
  seen() {
    return { monitored };
  }

  @Get("/host")
  async host() {
    const { dev, env } = await GetRuntimeInfo();
    const own = await GetModuleInfo(OWN_MODULE);
    return {
      runtime: { dev, env },
      module: OWN_MODULE,
      status: own.status,
      isRunning: (await ListModules()).includes("@antelopejs/dms"),
      provided,
      lifecycle,
    };
  }

  /** The history of a row, which the dashboard shows in the settings of the workspace. */
  @Get("/history/:workspace/:row")
  async history(
    @Parameter("workspace") tenantId: string,
    @Parameter("row") recordId: string,
  ) {
    return ListAuditEvents({ tenantId, recordId, limit: 20 });
  }

  /** The token an AI agent of a member calls the DMS with. */
  @Post("/agent")
  async agent(@JSONBody() body: unknown) {
    const session = Session.parse(body);
    const { token } = await issueMemberToken({
      ...session,
      scope: "read",
      ttlMs: 60_000,
    });
    return { token };
  }

  /** Replaces what a role of a workspace grants, and returns what it granted. */
  @Put("/role/:workspace")
  async role(
    @Parameter("workspace") workspace: string,
    @JSONBody() body: unknown,
  ) {
    const { name, permissions } = Role.parse(body);
    const roles = GetModel(RoleModel, workspace);
    const role = (await roles.getAll()).find((one) => one.name === name);
    if (!role) throw new HTTPResult(404, { name });
    await roles.update(role._id, { permissions });
    return { permissions: role.permissions };
  }

  @Post("/load")
  async load() {
    await LoadModule("nothing", { source: { type: "local", path: "nowhere" } });
    return { isLoaded: true };
  }
}
