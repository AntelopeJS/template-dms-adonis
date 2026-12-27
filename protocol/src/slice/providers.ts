import { HTTPResult } from "@antelopejs/interface-api";
import {
  type AsyncProxy,
  IsInterfaceProxy,
  type RegisteringProxy,
} from "@antelopejs/interface-core";

type AnyFunction = Parameters<AsyncProxy["onCall"]>[0];

interface RegisteringImplementation {
  register: AnyFunction;
  unregister: AnyFunction;
}

interface Implementation {
  [name: string]: Port;
}

type Port = AnyFunction | RegisteringImplementation | Implementation;

const NOT_SERVED_STATUS = 501;

const isFunction = (port: Port | undefined): port is AnyFunction =>
  typeof port === "function";

const isRegistering = (
  port: Port | undefined,
): port is RegisteringImplementation =>
  typeof port === "object" &&
  typeof port.register === "function" &&
  typeof port.unregister === "function";

const isAsyncProxy = (value: unknown): value is AsyncProxy =>
  IsInterfaceProxy(value, "async");

const carriesProxy = (value: unknown): value is { proxy: AsyncProxy } =>
  typeof value === "function" && "proxy" in value && isAsyncProxy(value.proxy);

const isRegisteringProxy = (value: unknown): value is RegisteringProxy =>
  IsInterfaceProxy(value, "registering");

const isNamespace = (value: unknown): value is Record<string, never> =>
  typeof value === "object" && value !== null;

function refuse(port: string): AnyFunction {
  return () => {
    throw new HTTPResult(NOT_SERVED_STATUS, {
      message: `${port} is not served by this host`,
    });
  };
}

/**
 * Attaches `implementation` to the proxies a contract module declares, and a
 * 501 to every call it leaves out. Without a runtime an unattached call waits
 * for a provider that never comes, so the request would hang.
 */
export function provide(
  contract: string,
  declaration: NonNullable<unknown>,
  implementation: Implementation = {},
): void {
  const ours = new Map(Object.entries(implementation));
  const declared: Array<[string, unknown]> = Object.entries(declaration);
  for (const [name, port] of declared) {
    const own = ours.get(name);
    ours.delete(name);
    const path = `${contract}.${name}`;
    const proxy = carriesProxy(port) ? port.proxy : port;
    if (isAsyncProxy(proxy)) {
      proxy.onCall(isFunction(own) ? own : refuse(path));
    } else if (isRegisteringProxy(proxy)) {
      if (isRegistering(own)) proxy.onHandlers(own.register, own.unregister);
    } else if (name === "internal" && isNamespace(proxy)) {
      const isNested = own && !isFunction(own) && !isRegistering(own);
      provide(path, proxy, isNested ? own : {});
    }
  }
  if (ours.size > 0)
    throw new Error(`${contract} declares no ${[...ours.keys()].join(", ")}`);
}
