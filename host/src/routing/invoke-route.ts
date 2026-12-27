import {
  type ComputedParameter,
  type ControllerClass,
  ControllerMeta,
  type HTTPBody,
  HTTPResult,
  type RequestContext,
  runWithRequestPrincipal,
} from "@antelopejs/interface-api";
import { GetMetadata } from "@antelopejs/interface-core";
import type { RouteMatch } from "./route-tree";

/** What a route answers: a response, the body of one, or nothing. */
export type RouteAnswer = HTTPResult | HTTPBody | undefined;

type RouteCallback = (...args: unknown[]) => RouteAnswer | Promise<RouteAnswer>;

type Instance = InstanceType<ControllerClass>;
type Instances = Map<ControllerClass, Promise<Instance>>;

const instancesOf = new WeakMap<RequestContext["rawRequest"], Instances>();

/** A body or a query that does not parse is the client's mistake: 400. */
async function provided(
  provider: NonNullable<ComputedParameter["provider"]>,
  controller: Instance,
  context: RequestContext,
) {
  try {
    const value: unknown = await provider.call(controller, context);
    return value;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new HTTPResult(400, `Malformed request: ${error.message}`);
  }
}

async function resolveParameter(
  parameter: ComputedParameter | null | undefined,
  controller: Instance,
  context: RequestContext,
) {
  if (!parameter?.provider) return undefined;
  let value = await provided(parameter.provider, controller, context);
  for (const modifier of parameter.modifiers)
    value = await modifier.call(controller, context, value);
  return value;
}

/** Fills in the properties of a controller, and runs the guards of its class: `interface-api` keeps each guard as a property under a symbol, which `Object.entries` leaves out. */
async function buildController<T extends object>(
  controllerClass: ControllerClass<T>,
  context: RequestContext,
): Promise<T> {
  const controller = new controllerClass();
  const { computed_props: properties } = GetMetadata(
    controllerClass,
    ControllerMeta,
  );
  await Promise.all(
    Reflect.ownKeys(properties).map(async (key) => {
      const parameter = properties[key];
      const value = await resolveParameter(parameter, controller, context);
      Object.assign(controller, { [key]: value });
    }),
  );
  return controller;
}

/** The controller of a request: built once, and shared by the routes that surround the handler. */
export async function controllerOf<T extends object>(
  controllerClass: ControllerClass<T>,
  context: RequestContext,
): Promise<T> {
  const instances: Instances = instancesOf.get(context.rawRequest) ?? new Map();
  instancesOf.set(context.rawRequest, instances);
  const existing = await instances.get(controllerClass);
  if (existing instanceof controllerClass) return existing;
  const built = buildController(controllerClass, context);
  instances.set(controllerClass, built);
  return built;
}

/** Runs one route with its parameters, under the principal the request carries, and returns what it answered. */
export async function invokeRoute(
  { route: { handler }, parameters }: RouteMatch,
  context: RequestContext,
): Promise<RouteAnswer> {
  context.routeParameters = parameters;
  const controller = await controllerOf(handler.controller, context);
  const args = await Promise.all(
    handler.parameters.map((parameter) =>
      resolveParameter(parameter, controller, context),
    ),
  );
  const callback: RouteCallback = handler.callback;
  const call = () => callback.apply(controller, args);
  return context.principal
    ? runWithRequestPrincipal(context.principal, call)
    : call();
}
