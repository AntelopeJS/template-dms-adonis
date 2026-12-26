import type { ControllerClass, RouteHandler } from "@antelopejs/interface-api";
import { Logging } from "@antelopejs/interface-core/logging";
import {
  GetModel,
  RegisterSchema,
} from "@antelopejs/interface-database-decorators";
import type { AuditEvent } from "@antelopejs/interface-dms/audit-trail";
import {
  CORE_SCHEMA_NAME,
  DEFAULT_TENANT_ID,
  DEFAULT_TENANT_NAME,
  TENANT_SCHEMA_NAME,
} from "@antelopejs/interface-dms/constants";
import { TenantModel } from "@antelopejs/interface-dms/db";
import { Hook, SettleHook } from "@antelopejs/interface-dms/hooks";
import * as mongodb from "@antelopejs/mongodb";
import { permissionsImplementation } from "./access";
import { authImplementation } from "./auth";
import { provide } from "./providers";
import { type HostRequest, RouteTable } from "./routes";
import { tableImplementation, tableRealtimeImplementation } from "./table";

export interface DmsOptions {
  jwtSecret: string;
  mongodbUrl: string;
  database: string;
  apiBaseUrl: string;
  clientBaseUrl: string;
}

export interface AttachedDms {
  addresses: string[];
  handle: RouteTable["handle"];
  close(): Promise<void>;
}

/** A page module: importing it registers its pages, `construct` its hooks. */
export interface PageModule {
  construct?(): void | Promise<void>;
}

async function provideHttp(routes: RouteTable): Promise<void> {
  const table = {
    register: (id: string, route: RouteHandler) => routes.register(id, route),
    unregister: (id: string) => routes.unregister(id),
  };
  provide("interface-api", await import("@antelopejs/interface-api"), {
    routesProxy: table,
    GetControllerInstance: (
      controller: ControllerClass,
      context: Parameters<RouteTable["controller"]>[1],
    ) => routes.controller(controller, context),
  });
}

function auditImplementation() {
  const log = (events: AuditEvent[]) => {
    for (const { action, table, recordId } of events)
      Logging.Info(`[audit] ${action} ${table} ${recordId}`);
  };
  return {
    RecordAuditEvent: (event: AuditEvent) => log([event]),
    RecordAuditEvents: log,
  };
}

/** The contracts outside the slice: each of their calls answers 501. */
const NOT_SERVED = {
  guards: () => import("@antelopejs/interface-dms/guards"),
  ai: () => import("@antelopejs/interface-dms/ai"),
  attachments: () => import("@antelopejs/interface-dms/attachments"),
  "client-ip": () => import("@antelopejs/interface-dms/client-ip"),
  "connection-access": () =>
    import("@antelopejs/interface-dms/connection-access"),
  "html-render": () => import("@antelopejs/interface-dms/html-render"),
  "invite-extensions": () =>
    import("@antelopejs/interface-dms/invite-extensions"),
  "layout-banners": () => import("@antelopejs/interface-dms/layout-banners"),
  notifications: () => import("@antelopejs/interface-dms/notifications"),
  "quick-actions": () => import("@antelopejs/interface-dms/quick-actions"),
  realtime: () => import("@antelopejs/interface-dms/realtime"),
  uploads: () => import("@antelopejs/interface-dms/uploads"),
  "base/export-jobs": () =>
    import("@antelopejs/interface-dms/base/export-jobs"),
  "base/tenant-export-archive": () =>
    import("@antelopejs/interface-dms/base/tenant-export-archive"),
};

async function provideDms(options: DmsOptions): Promise<void> {
  const { pagesImplementation } = await import("./pages");
  const allowed = async () => ({ allowed: true });
  provide(
    "auth",
    await import("@antelopejs/interface-dms/auth"),
    authImplementation(options.jwtSecret),
  );
  provide(
    "permissions",
    await import("@antelopejs/interface-dms/permissions"),
    permissionsImplementation,
  );
  provide(
    "permissions-resolver",
    await import("@antelopejs/interface-dms/permissions-resolver"),
    {
      ApplyPermissionsResolvers: (_user, _tenant, base: Set<string>) => base,
    },
  );
  provide(
    "tenant-access",
    await import("@antelopejs/interface-dms/tenant-access"),
    { CheckTenantAccess: allowed, EvaluateTenantAccess: async () => [] },
  );
  provide(
    "page",
    await import("@antelopejs/interface-dms/page"),
    pagesImplementation,
  );
  provide(
    "table-view",
    await import("@antelopejs/interface-dms/base/table-view/data-functions"),
    tableImplementation,
  );
  provide(
    "table-view/realtime",
    await import("@antelopejs/interface-dms/base/table-view/realtime"),
    tableRealtimeImplementation,
  );
  provide(
    "audit-trail",
    await import("@antelopejs/interface-dms/audit-trail"),
    auditImplementation(),
  );
  provide(
    "client-base-url",
    await import("@antelopejs/interface-dms/client-base-url"),
    { GetClientBaseUrl: () => options.clientBaseUrl },
  );
  provide(
    "api-base-url",
    await import("@antelopejs/interface-dms/api-base-url"),
    { GetApiBaseUrl: () => options.apiBaseUrl },
  );
  provide(
    "saas-mode",
    await import("@antelopejs/interface-dms/utils/saas-mode"),
    { internal: { IsSaasModeRegistered: () => false } },
  );
  for (const [contract, load] of Object.entries(NOT_SERVED))
    provide(contract, await load());
}

async function provideDatabase(options: DmsOptions): Promise<void> {
  await mongodb.construct({
    url: options.mongodbUrl,
    database: options.database,
  });
  mongodb.start();
}

async function ensureDefaultTenant(): Promise<void> {
  const tenants = GetModel(TenantModel);
  const now = new Date();
  try {
    await tenants.insert({
      _id: DEFAULT_TENANT_ID,
      name: DEFAULT_TENANT_NAME,
      createdAt: now,
      updatedAt: now,
    });
  } catch (error) {
    if (!(await tenants.get(DEFAULT_TENANT_ID))) throw error;
  }
}

/**
 * Serves the DMS from a process that runs no AntelopeJS module: attaches the
 * contracts the page modules are written against, then opens the database.
 * The host mounts `handle` on each of `addresses`.
 */
export async function attachDms(
  options: DmsOptions,
  pageModules: PageModule[],
): Promise<AttachedDms> {
  const routes = new RouteTable();
  await provideHttp(routes);
  await provideDms(options);
  await import("./ambient");
  await provideDatabase(options);
  for (const module of pageModules) await module.construct?.();
  await RegisterSchema(CORE_SCHEMA_NAME);
  await RegisterSchema(TENANT_SCHEMA_NAME);
  await ensureDefaultTenant();
  await SettleHook(Hook.DATABASE_INITIALIZED);
  return {
    addresses: routes.addresses(),
    handle: (request: HostRequest) => routes.handle(request),
    async close() {
      mongodb.stop();
      await mongodb.destroy();
    },
  };
}
