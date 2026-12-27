import { antelopeKnipConfig } from "@antelopejs/tooling-configs/knip";

export default antelopeKnipConfig({
  /**
   * `src/hosts/antelope.ts`, `src/hosts/nest.ts` and `src/suite/loader.ts` run by path, in a process of their own;
   * `dmsFrontend` names `src/frontend-module.ts`; `antelope.config.ts` is read by `ajs dms`.
   */
  entry: [
    "antelope.config.ts",
    "src/hosts/antelope.ts",
    "src/hosts/nest.ts",
    "src/frontend-module.ts",
    "src/suite/loader.ts",
    "src/suite/*.browser.ts",
  ],
  /** The dashboard build compiles `frontend-vue` in a workspace of its own. */
  ignore: ["frontend-vue/**"],
});
