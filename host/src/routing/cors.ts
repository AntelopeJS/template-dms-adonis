import {
  type AllowedOrigin,
  type CorsConfig,
  HTTPResult,
  type RequestContext,
} from "@antelopejs/interface-api";

const DEFAULT_METHODS = ["GET", "HEAD", "PUT", "PATCH", "POST", "DELETE"];
/** What a browser reads as "no origin", for a page that may not call. */
const NO_ORIGIN = "false";

function allows(origin: string, allowed: AllowedOrigin | undefined): boolean {
  if (Array.isArray(allowed)) return allowed.some((one) => allows(origin, one));
  return allowed instanceof RegExp ? allowed.test(origin) : allowed === origin;
}

/** Adds the CORS headers of `config` to the response, and returns the whole answer to a preflight request. */
export function applyCors(
  config: CorsConfig,
  { rawRequest, response }: RequestContext,
): HTTPResult | undefined {
  const { origin, ...headers } = rawRequest.headers;
  const isPreflight =
    rawRequest.method === "OPTIONS" &&
    headers["access-control-request-method"] !== undefined;
  const answer = isPreflight ? new HTTPResult(204, null) : response;
  const isAllowed = origin && allows(origin, config.allowedOrigins);
  answer.addHeader(
    "Access-Control-Allow-Origin",
    isAllowed ? origin : NO_ORIGIN,
  );
  answer.addHeader("Vary", "Origin");
  if (config.credentials ?? true)
    answer.addHeader("Access-Control-Allow-Credentials", "true");
  if (!isPreflight) return undefined;
  answer.addHeader("Vary", "Origin, Access-Control-Request-Headers");
  answer.addHeader(
    "Access-Control-Allow-Methods",
    (config.allowedMethods ?? DEFAULT_METHODS).join(","),
  );
  answer.addHeader(
    "Access-Control-Allow-Headers",
    config.allowedHeaders?.join(",") ??
      headers["access-control-request-headers"] ??
      "",
  );
  if (config.maxAge !== undefined)
    answer.addHeader("Access-Control-Max-Age", String(config.maxAge));
  answer.addHeader("Content-Length", "0");
  return answer;
}
