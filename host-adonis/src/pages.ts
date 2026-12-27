import type { HttpContext } from "@adonisjs/core/http";
import type { HttpRouterService } from "@adonisjs/core/types";
import type { NextFn } from "@adonisjs/core/types/http";
import { z } from "zod";
import {
  type DeclaredRoute,
  type DmsRequest,
  openPages,
  openRequest,
  type PagesOptions,
  runRequest,
} from "@antelopejs/host/framework";
import { type Action, type Page, Refusal } from "@antelopejs/host/pages";

declare module "@adonisjs/core/http" {
  interface HttpContext {
    /** What `can` checked and read: the member, their workspace, what they asked for and the values to write. */
    dms: DmsRequest;
  }
}

const Handle = z.custom<object>();
const checks = new WeakMap<object, DeclaredRoute["check"]>();

/** Middleware of a route: lets in the members who hold `action` on the page. */
export function can(page: Page, action: Action) {
  const middleware = async (context: HttpContext, next: NextFn) => {
    const { request, response } = context;
    try {
      context.dms = await openRequest(page, action, {
        message: request.request,
        reply: response.response,
        body: request.body(),
      });
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      error.handle(error, context);
      return;
    }
    await runRequest(context.dms, next);
  };
  checks.set(middleware, { page, action });
  return middleware;
}

/** Adds the pages to the dashboard, once the routes are declared. The application does not start when one of them is open to everyone. */
export async function serveDmsPages(
  router: HttpRouterService,
  pages: Page[],
  options?: PagesOptions,
): Promise<void> {
  router.commit();
  const routes = Object.values(router.toJSON())
    .flat()
    .flatMap(({ methods, pattern, middleware }) => {
      const check = [...middleware.all()]
        .map((entry) =>
          checks.get("handle" in entry ? Handle.parse(entry.handle) : entry),
        )
        .find(Boolean);
      return methods
        .filter((method) => method !== "HEAD")
        .map((method) => ({ method, path: pattern, check }));
    });
  await openPages(pages, routes, options);
}
