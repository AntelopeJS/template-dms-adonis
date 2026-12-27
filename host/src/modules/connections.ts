import { type AsyncProxy, IsInterfaceProxy } from "@antelopejs/interface-core";
import { internal } from "@antelopejs/interface-core/internal";
import { z } from "zod";
import {
  installedPackage,
  loadMain,
  type ModulePackage,
} from "./module-package";

/** What an interface exports: its calls, alone or in nested namespaces, beside its types' values. */
const Exports = z.record(z.string(), z.unknown());
type Exports = z.infer<typeof Exports>;

const isAsyncProxy = (value: unknown): value is AsyncProxy =>
  IsInterfaceProxy(value, "async");

const isCall = (value: unknown): value is { proxy: unknown } =>
  typeof value === "function" && "proxy" in value;

const isNamespace = (value: unknown): value is Exports =>
  typeof value === "object" && value !== null && !IsInterfaceProxy(value);

/** Makes every call an interface declares fail at once: without a provider it would wait for ever. */
function rejectCalls(
  name: string,
  exported: Exports,
  seen = new Set<Exports>(),
): void {
  if (seen.has(exported)) return;
  seen.add(exported);
  for (const value of Object.values(exported)) {
    const declared = isCall(value) ? value.proxy : value;
    if (isAsyncProxy(declared))
      declared.onCall(() => {
        throw new Error(`No module of this process implements ${name}`);
      });
    else if (isNamespace(declared)) rejectCalls(name, declared, seen);
  }
}

/** Which module implements each interface, by interface name. */
export type Providers = ReadonlyMap<string, string>;

export function providersOf(
  packages: ReadonlyMap<string, ModulePackage>,
): Providers {
  const providers = new Map<string, string>();
  for (const [id, { manifest }] of packages)
    for (const name of manifest.antelopeJs?.implements ?? [])
      providers.set(name, id);
  return providers;
}

/** The interface packages a module imports, as installed beside it. A package that implements an interface is a module. */
function interfacesOf({
  folder,
  manifest: { dependencies, optionalDependencies },
}: ModulePackage): Map<string, ModulePackage> {
  const names = Object.keys({ ...dependencies, ...optionalDependencies });
  return new Map(
    names.flatMap((name) => {
      const found = installedPackage(name, folder);
      return found?.manifest.antelopeJs?.implements.length === 0
        ? [[name, found]]
        : [];
    }),
  );
}

/** Code that calls another copy of an interface than its provider waits for ever. */
function assertSameCopy(
  name: string,
  { folder }: ModulePackage,
  { folder: other }: ModulePackage,
): void {
  if (folder !== other)
    throw new Error(`${name} is installed twice: ${folder} and ${other}`);
}

/**
 * Tells each module which of its interfaces have a provider, as
 * `GetInterfaceInstances` reports it, and settles those that have none: a
 * required interface fails the start, an optional one rejects its calls. The
 * application in `projectFolder` must reach the same copies as the modules.
 */
export function connect(
  packages: ReadonlyMap<string, ModulePackage>,
  providers: Providers,
  projectFolder: string,
): void {
  const known = new Map<string, ModulePackage>();
  for (const [id, module] of packages) {
    const connections: (typeof internal.interfaceConnections)[string] = {};
    internal.interfaceConnections[id] = connections;
    for (const [name, declared] of interfacesOf(module)) {
      assertSameCopy(name, known.get(name) ?? declared, declared);
      known.set(name, declared);
      const provider = providers.get(name);
      const isRequired = Object.hasOwn(module.manifest.dependencies, name);
      if (provider !== undefined)
        connections[name] = [{ path: name, provider, selected: true }];
      else if (isRequired && !declared.manifest.antelopeJs?.standalone)
        throw new Error(`${id} needs a module that implements ${name}`);
    }
  }
  for (const [name, declared] of known) {
    const own = installedPackage(name, projectFolder);
    assertSameCopy(name, own ?? declared, declared);
    if (!providers.has(name)) rejectCalls(name, loadMain(declared, Exports));
  }
}
