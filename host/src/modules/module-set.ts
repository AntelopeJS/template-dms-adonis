import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Logging } from "@antelopejs/interface-core/logging";
import {
  Events,
  type ModuleDeclaration,
  type ModuleInfo,
  RunWithModuleContext,
} from "@antelopejs/interface-core/modules";
import { z } from "zod";
import { connect, providersOf } from "./connections";
import {
  installedPackage,
  loadMain,
  type ModulePackage,
  packageIn,
  resolveAliases,
} from "./module-package";

/** What a module receives as it is written in the configuration. The module checks it. */
type ModuleConfig = ModuleInfo["config"];

/** One module to run, under its package name. */
export interface ModuleEntry {
  /** Its folder, from the project's. An installed package needs none. */
  path?: string;
  config?: ModuleConfig;
}

export type ModuleEntries = Record<string, ModuleEntry>;

type Step = (config?: ModuleConfig) => void | Promise<void>;

const isStep = (value: unknown): value is Step => typeof value === "function";
const Step = z.custom<Step>(isStep, "is not a function").optional();

/** What the main file of a module exports for its host. */
const Lifecycle = z.object({
  construct: Step,
  start: Step,
  drain: Step,
  stop: Step,
  destroy: Step,
});
type Lifecycle = z.infer<typeof Lifecycle>;

interface HostedModule extends ModulePackage {
  id: string;
  source: NonNullable<ModuleDeclaration["source"]>;
  config: ModuleConfig;
  lifecycle: Lifecycle;
  status: ModuleInfo["status"];
}

/**
 * This package. It is a module too: its `package.json` declares that it
 * implements the interfaces `contract.ts` answers, as `@antelopejs/api` does.
 */
const HOST = {
  "@antelopejs/host": { path: path.join(__dirname, "../..") },
} satisfies ModuleEntries;

/** How long the modules may finish their work before they stop, as on AntelopeJS. */
const DRAIN_TIMEOUT_MS = 5000;

/** Waits for every step, so nothing still runs when a failure is reported. */
async function settleAll(steps: Array<Promise<void>>): Promise<void> {
  const errors: unknown[] = [];
  await Promise.all(
    steps.map((step) => step.catch((error: unknown) => errors.push(error))),
  );
  if (errors.length > 1)
    throw new AggregateError(errors, "Several modules failed to start");
  if (errors.length === 1) throw errors[0];
}

/** Each module after the modules that implement what it imports. */
function providersFirst(
  modules: ReadonlyMap<string, HostedModule>,
  providers: ReadonlyMap<string, string>,
): HostedModule[] {
  const ordered = new Set<HostedModule>();
  const visiting = new Set<HostedModule>();
  const visit = (module: HostedModule | undefined) => {
    if (!module || visiting.has(module)) return;
    visiting.add(module);
    for (const name of Object.keys(module.manifest.dependencies))
      visit(modules.get(providers.get(name) ?? ""));
    ordered.add(module);
  };
  for (const module of modules.values()) visit(module);
  return [...ordered];
}

function hosted(
  id: string,
  { path: folder, config = {} }: ModuleEntry,
  projectFolder: string,
): HostedModule {
  const found =
    folder === undefined
      ? installedPackage(id, projectFolder)
      : packageIn(path.resolve(projectFolder, folder));
  if (!found) throw new Error(`${id} is not installed in ${projectFolder}`);
  const { name, version } = found.manifest;
  return {
    ...found,
    id,
    source:
      folder === undefined
        ? { type: "package", package: name, version }
        : { type: "local", path: found.folder },
    config,
    lifecycle: {},
    status: "unknown",
  };
}

/** Runs a module's own code as that module, so what it registers is known as its own. */
async function run(
  { id, lifecycle, config }: HostedModule,
  step: keyof Lifecycle,
): Promise<void> {
  await RunWithModuleContext({ module: id }, async () => {
    await lifecycle[step]?.(step === "construct" ? config : undefined);
  });
}

async function takeDown(
  module: HostedModule,
  step: "drain" | "stop" | "destroy",
): Promise<void> {
  try {
    await run(module, step);
  } catch (error) {
    Logging.Error(`[@antelopejs/host] ${module.id} failed to ${step}:`, error);
  }
}

/**
 * The modules of one process, started and stopped in the order the AntelopeJS
 * core gives them: every `construct`, every `start`, then `ModulesStarted`;
 * `ModulesStopping`, every `drain`, then each `stop` and each `destroy`, a
 * module before the ones it calls.
 */
export class ModuleSet {
  private readonly modules: ReadonlyMap<string, HostedModule>;
  /** The loaded ones, each after the modules it calls. */
  private loaded: HostedModule[] = [];

  constructor(
    entries: ModuleEntries,
    private readonly projectFolder: string,
  ) {
    this.modules = new Map(
      Object.entries({ ...HOST, ...entries }).map(([id, entry]) => [
        id,
        hosted(id, entry, projectFolder),
      ]),
    );
  }

  ids(): string[] {
    return [...this.modules.keys()];
  }

  info(id: string): ModuleInfo {
    const module = this.modules.get(id);
    if (!module) throw new Error(`Module not found: ${id}`);
    return {
      source: module.source,
      config: module.config,
      disabledExports: [],
      importOverrides: {},
      localPath: module.folder,
      status: module.status,
    };
  }

  /** What the configuration declares, as the module store reads it. */
  declarations(): Record<string, ModuleDeclaration> {
    return Object.fromEntries(
      [...this.modules.values()].map(({ id, source, config }) => [
        id,
        { source, config },
      ]),
    );
  }

  private load(): void {
    const providers = providersOf(this.modules);
    resolveAliases([...this.modules.values()]);
    connect(this.modules, providers, this.projectFolder);
    for (const module of providersFirst(this.modules, providers)) {
      module.lifecycle = RunWithModuleContext({ module: module.id }, () =>
        loadMain(module, Lifecycle),
      );
      module.status = "loaded";
      this.loaded.push(module);
    }
  }

  private async bringUp(): Promise<void> {
    this.load();
    await settleAll(
      this.loaded.map(async (module) => {
        module.status = "constructed";
        await run(module, "construct");
        Events.ModuleConstructed.emit(module.id);
      }),
    );
    await settleAll(
      this.loaded.map(async (module) => {
        await run(module, "start");
        module.status = "active";
        Events.ModuleStarted.emit(module.id);
      }),
    );
    Events.ModulesStarted.emit();
  }

  /** Starts every module. When one fails, those already up are taken down again. */
  async start(): Promise<void> {
    try {
      await this.bringUp();
    } catch (error) {
      await this.stop();
      throw error;
    }
  }

  /**
   * Stops every module once `requests`, those still running, have ended or the
   * time to drain is up. One that fails is logged and holds none of the others back.
   */
  async stop(requests: Promise<void> = Promise.resolve()): Promise<void> {
    const modules = this.loaded.toReversed();
    const active = modules.filter(({ status }) => status === "active");
    Events.ModulesStopping.emit();
    const drained = active.map((module) => takeDown(module, "drain"));
    await Promise.race([
      Promise.all([requests, ...drained]),
      sleep(DRAIN_TIMEOUT_MS, undefined, { ref: false }),
    ]);
    for (const module of active) {
      await takeDown(module, "stop");
      module.status = "constructed";
      Events.ModuleStopped.emit(module.id);
    }
    for (const module of modules) {
      if (module.status !== "constructed") continue;
      await takeDown(module, "destroy");
      module.status = "loaded";
      Events.ModuleDestroyed.emit(module.id);
    }
  }
}
