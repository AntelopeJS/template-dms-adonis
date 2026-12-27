import type { RegisteredRouteHandler } from "@antelopejs/interface-api";

export type RouteParameters = Record<string, string>;

export interface RouteMatch {
  route: RegisteredRouteHandler;
  parameters: RouteParameters;
}

/** A segment that holds parameters, such as `:id` or `:name.json`. */
interface NamedSegment {
  pattern: RegExp;
  names: string[];
  next: RouteTree;
}

/** `::rest`, and the segments that must follow what it takes. */
interface RestSegment {
  name: string;
  suffix: string[];
  next: RouteTree;
}

const REST = "::";
const PARAMETER_OR_MARK = /:([a-z\d]+)|[^a-z\d]/gi;

export const segmentsOf = (path: string) => path.split("/").filter(Boolean);

/** A parameter runs to the character that follows it in the segment, or to the end. */
function compileSegment(segment: string): NamedSegment {
  const names: string[] = [];
  const source = segment.replaceAll(
    PARAMETER_OR_MARK,
    (text: string, name: string | undefined, offset: number) => {
      if (name === undefined) return `\\${text}`;
      names.push(name);
      const end = segment[offset + text.length];
      return end === undefined ? "(.*)" : `([^\\${end}]*)`;
    },
  );
  return {
    pattern: new RegExp(`^${source}$`),
    names,
    next: new RouteTree(),
  };
}

function entryOf<T>(entries: Map<string, T>, key: string, create: () => T): T {
  const existing = entries.get(key);
  if (existing !== undefined) return existing;
  const created = create();
  entries.set(key, created);
  return created;
}

/**
 * The routes of one mode and one method, by segment. A path tries a literal
 * segment first, then the segments with parameters in the order they were
 * registered, then `::rest`: the order `@antelopejs/api` answers in.
 */
export class RouteTree {
  private readonly routes: RegisteredRouteHandler[] = [];
  private readonly fixed = new Map<string, RouteTree>();
  private readonly named = new Map<string, NamedSegment>();
  private readonly rests = new Map<string, RestSegment>();

  /** Adds a route and returns what removes it. */
  add(route: RegisteredRouteHandler): () => void {
    const { routes } = this.at(segmentsOf(route.handler.location));
    routes.push(route);
    return () => {
      routes.splice(routes.indexOf(route), 1);
    };
  }

  private at([segment, ...following]: string[]): RouteTree {
    if (segment === undefined) return this;
    if (segment.startsWith(REST))
      return entryOf(this.rests, [segment, ...following].join("/"), () => ({
        name: segment.slice(REST.length),
        suffix: following,
        next: new RouteTree(),
      })).next;
    const next = segment.includes(":")
      ? entryOf(this.named, segment, () => compileSegment(segment)).next
      : entryOf(this.fixed, segment, () => new RouteTree());
    return next.at(following);
  }

  /** The routes that answer `path`, first the one that wins. With `isPrefix`, also those of every address above it, from the root down. */
  *match(
    path: string[],
    isPrefix = false,
    parameters: RouteParameters = {},
  ): Generator<RouteMatch> {
    if (isPrefix || path.length === 0)
      for (const route of this.routes) yield { route, parameters };
    const [segment, ...following] = path;
    if (segment === undefined) return;
    yield* (
      this.fixed.get(segment)?.match(following, isPrefix, parameters) ?? []
    );
    for (const { pattern, names, next } of this.named.values()) {
      const values = pattern.exec(segment)?.slice(1);
      if (!values) continue;
      const found = names.map((name, index): [string, string] => [
        name,
        values[index] ?? "",
      ]);
      yield* next.match(following, isPrefix, {
        ...parameters,
        ...Object.fromEntries(found),
      });
    }
    for (const { name, suffix, next } of this.rests.values()) {
      const end = path.length - suffix.length;
      if (end < 1 || suffix.some((part, index) => part !== path[end + index]))
        continue;
      yield* next.match([], isPrefix, {
        ...parameters,
        [name]: path.slice(0, end).join("/"),
      });
    }
  }
}
