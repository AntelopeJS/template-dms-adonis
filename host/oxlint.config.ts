import { defineConfig } from "oxlint";
import {
  ANTELOPE_IGNORE_PATTERNS,
  antelopePreset,
} from "@antelopejs/tooling-configs/oxc/lint";

export default defineConfig({
  extends: [antelopePreset({ importSorting: false })],
  ignorePatterns: ANTELOPE_IGNORE_PATTERNS,
  overrides: [
    {
      /** These answer what `@antelopejs/api` answers, to any client: they are not sentences of a DMS module. */
      files: ["src/routing/**"],
      rules: { "antelopejs/refusal-message-is-key": "off" },
    },
  ],
});
