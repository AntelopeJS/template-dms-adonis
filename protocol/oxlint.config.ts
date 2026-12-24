import { defineConfig } from "oxlint";
import {
  ANTELOPE_IGNORE_PATTERNS,
  antelopePreset,
} from "@antelopejs/tooling-configs/oxc/lint";

export default defineConfig({
  extends: [antelopePreset({ importSorting: false })],
  /** Outside `tsconfig.json`: `ajs dms` compiles `antelope.config.ts` and `frontend-vue` against the dashboard's own types. */
  ignorePatterns: [
    ...ANTELOPE_IGNORE_PATTERNS,
    "antelope.config.ts",
    "frontend-vue/**",
  ],
});
