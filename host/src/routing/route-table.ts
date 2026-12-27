import {
  HandlerPriority,
  type RegisteredRouteHandler,
  type RouteHandler,
} from "@antelopejs/interface-api";
import { type RouteMatch, RouteTree } from "./route-tree";

export type AroundMode = "prefix" | "postfix" | "monitor";

/** The route a request runs, and the methods whose surrounding routes run with it. */
export interface SelectedRoute {
  match: RouteMatch | undefined;
  methods: string[];
}

const ANY_METHOD = "any";

function methodKey(method: string): string {
  const key = method.toLowerCase();
  return key === "" || key === "*" ? ANY_METHOD : key;
}

function decodeParameter(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Decodes each parameter once, after the segments matched as they were sent: an
 * encoded `/` stays inside its parameter, and a malformed escape leaves the
 * value as sent.
 */
function decoded({ route, parameters }: RouteMatch): RouteMatch {
  const values = Object.entries(parameters).map(
    ([name, value]): [string, string] => [name, decodeParameter(value)],
  );
  return { route, parameters: Object.fromEntries(values) };
}

const priorityOf = ({ route }: RouteMatch) =>
  route.handler.priority ?? HandlerPriority.NORMAL;

/** The routes the modules registered, by mode and method. */
export class RouteTable {
  private readonly trees = new Map<string, RouteTree>();
  private readonly registered = new Map<
    string,
    { route: RegisteredRouteHandler; remove: () => void }
  >();

  register(id: string, handler: RouteHandler): void {
    if (handler.mode === "websocket")
      throw new Error(
        `The websocket route ${handler.location} cannot run on this host`,
      );
    this.unregister(id);
    const key = `${handler.mode} ${methodKey(handler.method)}`;
    const tree = this.trees.get(key) ?? new RouteTree();
    this.trees.set(key, tree);
    const route = { id, handler };
    this.registered.set(id, { route, remove: tree.add(route) });
  }

  unregister(id: string): void {
    this.registered.get(id)?.remove();
    this.registered.delete(id);
  }

  /** Whether a route answers this path, for any method: an `OPTIONS` or a method nobody registered has an answer too. */
  answers(path: string[]): boolean {
    return [...this.trees].some(
      ([key, tree]) =>
        key.startsWith("handler ") && !tree.match(path).next().done,
    );
  }

  private find(method: string, path: string[]): RouteMatch | undefined {
    for (const key of [method, ANY_METHOD]) {
      const [match] = this.trees.get(`handler ${key}`)?.match(path) ?? [];
      if (match) return decoded(match);
    }
    return undefined;
  }

  /** A `HEAD` request without a route of its own runs the `GET` one. */
  select(method: string, path: string[]): SelectedRoute {
    const match = this.find(method, path);
    if (match || method !== "head") return { match, methods: [method] };
    const read = this.find("get", path);
    return { match: read, methods: read ? [method, "get"] : [method] };
  }

  /** The routes of `mode` that surround `path`, in the order they run. */
  around(mode: AroundMode, methods: string[], path: string[]): RouteMatch[] {
    return [...methods, ANY_METHOD]
      .flatMap((method) => [
        ...(this.trees.get(`${mode} ${method}`)?.match(path, true) ?? []),
      ])
      .map(decoded)
      .sort((a, b) => priorityOf(a) - priorityOf(b));
  }
}
