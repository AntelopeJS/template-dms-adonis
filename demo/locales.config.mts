import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const SOURCE_DIR = join(import.meta.dirname, "src");
const KEY_LITERAL = /\$((?:demo|helio)\.[\w.]+)/g;

/**
 * The keys written under `src`, test files included. A key completed at run time
 * reads as its prefix, which must be a message itself.
 */
function writtenKeys(): Set<string> {
  const files = readdirSync(SOURCE_DIR, { recursive: true, encoding: "utf8" });
  return new Set(
    files
      .filter((file) => file.endsWith(".ts"))
      .flatMap((file) => [
        ...readFileSync(join(SOURCE_DIR, file), "utf8").matchAll(KEY_LITERAL),
      ])
      .map(([, key = ""]) => key.replace(/\.$/, "")),
  );
}

/**
 * Read by `antelopejs-check-locales`. No `defineLocaleChecks`: the tooling-configs
 * this package installs does not export it.
 */
export default {
  *check(catalogs: ReadonlyMap<string, ReadonlyMap<string, string>>) {
    const keys = writtenKeys();
    for (const [locale, messages] of catalogs)
      for (const key of keys)
        if (!messages.has(key))
          yield `${locale}: src writes "$${key}", which has no message`;
  },
};
