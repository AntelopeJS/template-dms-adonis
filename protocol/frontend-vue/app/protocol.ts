import type { Ref } from "vue";
import {
  $fetch,
  type DmsModuleOptions,
  type DmsPluginSetup,
  useDmsState,
} from "#dms/frontend-module";

/** What the server and this dashboard each speak, once the server refused. */
export interface ProtocolRefusal {
  server: string;
  dashboard: string;
}

/** The options `src/frontend-module.ts` gives this module. */
export interface ProtocolOptions {
  version: string;
  header: string;
  mismatch: string;
}

const PROTOCOL_ENDPOINT = "/dms/protocol";
const BACKEND_PATH = /^\/(?:api|dms)\//;

type Fields = Partial<Record<string, unknown>>;

const isFields = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null;

export function protocolOptions({ public: own }: DmsModuleOptions) {
  const { protocol } = own;
  if (
    !isFields(protocol) ||
    typeof protocol.version !== "string" ||
    typeof protocol.header !== "string" ||
    typeof protocol.mismatch !== "string"
  )
    throw new Error("The protocol module got no protocol options");
  const { version, header, mismatch } = protocol;
  return { version, header, mismatch };
}

export function useProtocolRefusal(): Ref<ProtocolRefusal | undefined> {
  return useDmsState<ProtocolRefusal | undefined>(
    "dms-protocol-refusal",
    () => undefined,
    { transfer: true },
  );
}

function refusalIn(
  body: unknown,
  { mismatch }: ProtocolOptions,
): ProtocolRefusal | undefined {
  if (!isFields(body) || body.code !== mismatch) return undefined;
  const { server, dashboard } = body;
  return typeof server === "string" && typeof dashboard === "string"
    ? { server, dashboard }
    : undefined;
}

/** Asks the server before the first page draws. A server without the endpoint predates the protocol: the page draws as it does today. */
export function askServer(options: ProtocolOptions): DmsPluginSetup {
  return async () => {
    if (!import.meta.env.SSR) return;
    const refusal = useProtocolRefusal();
    try {
      await $fetch(PROTOCOL_ENDPOINT, {
        query: { dashboard: options.version },
      });
    } catch (error) {
      refusal.value = isFields(error)
        ? refusalIn(error.data, options)
        : undefined;
    }
  };
}

function isBackendRequest({ url }: Request): boolean {
  const { origin, pathname } = new URL(url);
  return origin === globalThis.location.origin && BACKEND_PATH.test(pathname);
}

/** Names the version on every later call, so a tab left open across a server upgrade is refused too. */
export function announceToServer(options: ProtocolOptions): DmsPluginSetup {
  return () => {
    const refusal = useProtocolRefusal();
    const send = globalThis.fetch.bind(globalThis);
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init);
      if (!isBackendRequest(request)) return send(request);
      request.headers.set(options.header, options.version);
      const response = await send(request);
      if (!response.ok) {
        const body: unknown = await response
          .clone()
          .json()
          .catch(() => undefined);
        refusal.value ??= refusalIn(body, options);
      }
      return response;
    };
  };
}
