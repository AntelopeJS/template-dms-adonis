import { z } from "zod";
import type { Dashboard, Who } from "./dashboard";

const RouteList = z.object({ routes: z.array(z.object({ ref: z.string() })) });

/** Sets the API console to every route. It opens on those of the project's own modules, and the hosts count these differently (`host/HOST.md`). */
export async function showEveryRoute(dashboard: Dashboard): Promise<void> {
  const settings = { method: "POST", body: { scope: "all" } };
  await dashboard.as("owner", "/api/monitoring/settings", settings);
}

/** Every route the API console lists, as `GET /path/:id`. */
export async function routesOf(dashboard: Dashboard): Promise<string[]> {
  const list = await dashboard.as("owner", "/api/monitoring/routes/list");
  return RouteList.parse(list.body)
    .routes.map(({ ref }) => ref)
    .sort();
}

const withoutParameters = (path: string) =>
  path.replace(/^(?!\/)/, "/").replaceAll(/::?\w+/g, "x");

const isRead = (route: string) => route.startsWith("GET ");

/**
 * Calls each route with an empty body and `x` as every parameter, and returns
 * `<status> <route>`. A route that is not for this member must answer 401 or 403
 * whatever it is sent, so a guard that does not run shows. A 401 is asked again
 * in a new session, because the route before may have ended this one. An owner
 * may do everything, so theirs are only read.
 */
export async function statusOfEachRoute(
  dashboard: Dashboard,
  who: Who,
  routes: string[],
): Promise<string[]> {
  const signIn = async () =>
    who === "nobody" ? undefined : (await dashboard.signIn(who)).access_token;
  let token = await signIn();
  const ask = async (route: string) => {
    const [method, path = "/"] = route.split(" ");
    const answer = await dashboard.send(withoutParameters(path), {
      method,
      headers: {
        "content-type": "application/json",
        ...(token && { authorization: `Bearer ${token}` }),
      },
      ...(!isRead(route) && { body: "{}" }),
    });
    await answer.body?.cancel();
    return answer.status;
  };
  const statuses: string[] = [];
  const asked = routes.filter((route) => who !== "owner" || isRead(route));
  for (const route of asked) {
    let status = await ask(route);
    if (status === 401 && token) {
      token = await signIn();
      status = await ask(route);
    }
    statuses.push(`${status} ${route}`);
  }
  return statuses;
}
