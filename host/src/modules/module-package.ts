import { readFileSync, realpathSync } from "node:fs";
import { createRequire, findPackageJSON, registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const Manifest = z.object({
  name: z.string(),
  version: z.string(),
  main: z.string().default("index.js"),
  dependencies: z.record(z.string(), z.string()).default({}),
  optionalDependencies: z.record(z.string(), z.string()).default({}),
  antelopeJs: z
    .object({
      implements: z.array(z.string()).default([]),
      baseUrl: z.string().default("."),
      paths: z.record(z.string(), z.array(z.string())).default({}),
      standalone: z.boolean().default(false),
    })
    .optional(),
});

/** A module's package: its folder and what its `package.json` declares. */
export interface ModulePackage {
  folder: string;
  manifest: z.infer<typeof Manifest>;
}

/** The folder is the real one: pnpm links a package's dependencies beside it, not beside the link. */
function readPackage(file: string): ModulePackage {
  const manifest = Manifest.parse(JSON.parse(readFileSync(file, "utf8")));
  return { folder: path.dirname(realpathSync(file)), manifest };
}

function findManifest(name: string, folder: string): string | undefined {
  try {
    return findPackageJSON(name, path.join(folder, "package.json"));
  } catch {
    return undefined;
  }
}

/** The package `name` that code in `folder` would import, or none when it is not installed. */
export function installedPackage(
  name: string,
  folder: string,
): ModulePackage | undefined {
  const file = findManifest(name, folder);
  return file === undefined ? undefined : readPackage(file);
}

/** The package in `folder`. */
export const packageIn = (folder: string): ModulePackage =>
  readPackage(path.join(folder, "package.json"));

/** The hot reload of AdonisJS refuses a file that a file it has not seen requires, so this one does. */
const load = createRequire(__filename);

/** Loads what a package exports and reads it with `schema`. */
export function loadMain<Main>(
  { folder, manifest }: ModulePackage,
  schema: z.ZodType<Main>,
): Main {
  return schema.parse(load(path.join(folder, manifest.main)));
}

interface Alias {
  folder: string;
  prefix: string;
  target: string;
}

function aliasesOf({ folder, manifest }: ModulePackage): Alias[] {
  if (!manifest.antelopeJs) return [];
  const { baseUrl, paths } = manifest.antelopeJs;
  return Object.entries(paths).flatMap(([pattern, [target]]) =>
    target === undefined
      ? []
      : [
          {
            folder: folder + path.sep,
            prefix: pattern.replace(/\*$/, ""),
            target: path.join(folder, baseUrl, target.replace(/\*$/, "")),
          },
        ],
  );
}

/**
 * Resolves the import aliases modules declare in `antelopeJs.paths`, such as
 * `@/db`, inside each module's own folder. A published module keeps them in
 * its compiled code.
 */
export function resolveAliases(packages: ModulePackage[]): void {
  const aliases = packages.flatMap(aliasesOf);
  if (aliases.length === 0) return;
  registerHooks({
    resolve(specifier, context, nextResolve) {
      const { parentURL } = context;
      if (!parentURL?.startsWith("file:")) return nextResolve(specifier);
      const parent = fileURLToPath(parentURL);
      const alias = aliases.find(
        ({ folder, prefix }) =>
          specifier.startsWith(prefix) && parent.startsWith(folder),
      );
      if (!alias) return nextResolve(specifier);
      const rest = specifier.slice(alias.prefix.length);
      return nextResolve(path.join(alias.target, rest));
    },
  });
}
