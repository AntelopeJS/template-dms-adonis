import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

const OUT = "frontend-vue/.dms-types";

/**
 * On GitHub Actions, writes the empty tsconfig the frontend tests need and the marker that lets
 * `ajs dms prepare-types` replace it. The real types take 40 seconds, and `pnpm lint`, their only
 * reader there, writes them itself.
 */
function writePlaceholder(): void {
  mkdirSync(OUT, { recursive: true });
  for (const file of ["dms-types.json", "tsconfig.json"]) {
    writeFileSync(`${OUT}/${file}`, "{}\n");
  }
}

if (process.env.GITHUB_ACTIONS) {
  writePlaceholder();
} else {
  execSync(`ajs dms prepare-types -q --out ${OUT}`, { stdio: "inherit" });
}
