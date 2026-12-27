import type {
  ControllerClass,
  CorsConfig,
  RequestContext,
  RouteHandler,
} from "@antelopejs/interface-api";
import * as interfaceApi from "@antelopejs/interface-api";
import { ImplementInterface } from "@antelopejs/interface-core";
import logEvents, {
  type Log,
} from "@antelopejs/interface-core/logging/listener";
import * as moduleManagement from "@antelopejs/interface-core/modules";
import * as runtimeInterface from "@antelopejs/interface-core/runtime";

/**
 * What the DMS and its modules ask of the process they run in. `HOST.md` says
 * when each part is asked, and who answers it on AntelopeJS.
 */
export interface HostContract {
  /** Every address the modules answer, added and removed while they run. */
  routes: {
    register(id: string, route: RouteHandler): void;
    unregister(id: string): void;
    /** The controller of a route, as `context`'s request sees it. */
    controller<T extends object>(
      controller: ControllerClass<T>,
      context: RequestContext,
    ): Promise<T>;
  };
  /** The origins browsers may call from. The DMS adds its dashboard's. */
  cors: {
    read(): CorsConfig;
    replace(config: CorsConfig): void;
  };
  runtime: runtimeInterface.RuntimeInfo;
  /** Receives every log entry of the modules, which print nothing themselves. */
  log(entry: Log): void;
  /** The modules this process runs, for the consoles that list them. */
  modules: {
    ids(): string[];
    info(id: string): moduleManagement.ModuleInfo;
    declarations(): Record<string, moduleManagement.ModuleDeclaration>;
  };
}

/** The module store shows this message to the owner. */
function notServed(call: string): () => never {
  return () => {
    throw new Error(
      `${call} is not served by this host: change its configuration and restart it`,
    );
  };
}

/**
 * Answers the contract for every module of this process. A call without an
 * answer would wait for ever, so the ones that change the modules at run time
 * fail at once. `ImplementInterface` throws when a new version of an
 * interface declares a call that is missing here.
 */
export function answerContract(host: HostContract): void {
  const routesProxy = {
    register: (id: string, route: RouteHandler) =>
      host.routes.register(id, route),
    unregister: (id: string) => host.routes.unregister(id),
  };
  logEvents.register((entry) => host.log(entry));
  ImplementInterface(interfaceApi, {
    routesProxy,
    internal: { routesProxy },
    GetControllerInstance: (controller, context) =>
      host.routes.controller(controller, context),
    GetCorsConfig: () => host.cors.read(),
    SetCorsConfig: (config: CorsConfig) => host.cors.replace(config),
    Listen: notServed("Listen"),
  });
  ImplementInterface(runtimeInterface, {
    GetRuntimeInfo: () => host.runtime,
    RegisterDevServer: notServed("RegisterDevServer"),
  });
  ImplementInterface(moduleManagement, {
    ListModules: () => host.modules.ids(),
    GetModuleInfo: (id: string) => host.modules.info(id),
    ListModuleDeclarations: () => host.modules.declarations(),
    LoadModule: notServed("LoadModule"),
    StartModule: notServed("StartModule"),
    StopModule: notServed("StopModule"),
    DestroyModule: notServed("DestroyModule"),
    ReloadModule: notServed("ReloadModule"),
    SaveModuleDeclaration: notServed("SaveModuleDeclaration"),
    RemoveModuleDeclaration: notServed("RemoveModuleDeclaration"),
    HoldReloads: notServed("HoldReloads"),
    ReleaseReloads: notServed("ReleaseReloads"),
  });
}
