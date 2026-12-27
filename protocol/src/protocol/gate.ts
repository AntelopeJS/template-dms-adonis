import {
  Controller,
  Get,
  HandlerPriority,
  HTTPResult,
  Parameter,
  Prefix,
  type QueryValue,
} from "@antelopejs/interface-api";
import {
  PROTOCOL_HEADER,
  PROTOCOL_MISMATCH,
  PROTOCOL_MISMATCH_STATUS,
  PROTOCOL_VERSION,
  understands,
} from "./version";

function refusal(dashboard: string | undefined): HTTPResult | undefined {
  if (dashboard === undefined || understands(dashboard)) return undefined;
  return new HTTPResult(PROTOCOL_MISMATCH_STATUS, {
    code: PROTOCOL_MISMATCH,
    server: PROTOCOL_VERSION,
    dashboard,
  });
}

/** Refuses a dashboard of another major before any route runs, sign-in included. */
export class ProtocolGate extends Controller("/") {
  @Prefix("any", "/dms", HandlerPriority.HIGHEST)
  beforeDms(@Parameter(PROTOCOL_HEADER, "header") dashboard?: string) {
    return refusal(dashboard);
  }

  @Prefix("any", "/api", HandlerPriority.HIGHEST)
  beforeApi(@Parameter(PROTOCOL_HEADER, "header") dashboard?: string) {
    return refusal(dashboard);
  }

  /** Asked before the first page draws, by the dashboard's server render, which may send no `x-dms-ui-*` header: `dashboard` names its version. */
  @Get("/dms/protocol")
  version(@Parameter("dashboard", "query") dashboard: QueryValue) {
    return (
      refusal(dashboard === true ? "" : dashboard) ?? {
        version: PROTOCOL_VERSION,
      }
    );
  }
}
