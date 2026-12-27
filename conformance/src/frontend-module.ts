import path from "node:path";
import type { AddFrontendModuleOptions } from "@antelopejs/interface-dms/page";
import {
  PROTOCOL_HEADER,
  PROTOCOL_MISMATCH,
  PROTOCOL_VERSION,
} from "./protocol/version";

interface ConformanceConfig {
  /** The version the dashboard claims, to see it refused; the one it is built with by default. */
  protocolVersion?: string;
}

/** The dashboard's half of the protocol: `ajs dms build` and `ajs dms start` read it from the project. */
export function frontendModule(
  config?: ConformanceConfig,
): AddFrontendModuleOptions {
  return {
    name: "dms-conformance-frontend-vue",
    sourcePath: path.join(__dirname, "../frontend-vue"),
    renderer: { name: "vue", version: "3" },
    priority: 100,
    options: {
      protocol: {
        version: config?.protocolVersion ?? PROTOCOL_VERSION,
        header: PROTOCOL_HEADER,
        mismatch: PROTOCOL_MISMATCH,
      },
    },
  };
}
