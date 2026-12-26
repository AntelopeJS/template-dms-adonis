import { antelopeKnipConfig } from "@antelopejs/tooling-configs/knip";

export default antelopeKnipConfig({
  /**
   * `src/hosts/antelope.ts`, `src/hosts/library.ts` and `src/conformance/loader.ts` run by path,
   * in a process of their own; `dmsFrontend` names `src/frontend-module.ts`; `antelope.config.ts` is read by `ajs dms`.
   */
  entry: [
    "antelope.config.ts",
    "src/hosts/antelope.ts",
    "src/hosts/library.ts",
    "src/frontend-module.ts",
    "src/conformance/loader.ts",
  ],
  /** The dashboard build compiles `frontend-vue` in a workspace of its own. */
  ignore: ["frontend-vue/**"],
});
