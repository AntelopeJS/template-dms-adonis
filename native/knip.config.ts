import { antelopeKnipConfig } from "@antelopejs/tooling-configs/knip";

export default antelopeKnipConfig({
  /** The applications of `examples/` run by path, in a process of their own. */
  entry: [
    "src/module.ts",
    "examples/nest/main.ts",
    "examples/beside/server.ts",
  ],
  ignore: ["examples/adonis/**"],
});
