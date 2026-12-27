import type { IncomingMessage, ServerResponse } from "node:http";
import {
  HTTPResult,
  IsHTTPResult,
  type RequestContext,
} from "@antelopejs/interface-api";
import {
  WriteObservers,
  type WriteEvent,
} from "@antelopejs/interface-database";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { authenticateRequestUser } from "@antelopejs/interface-dms/auth";
import { getClientIp } from "@antelopejs/interface-dms/client-ip";
import { RoleModel, TenantMemberModel } from "@antelopejs/interface-dms/db";
import { GetEffectiveUserPermissions } from "@antelopejs/interface-dms/permissions";
import { getRequestTenantId } from "@antelopejs/interface-dms/request-tenant";
import { AssertTenantAccess } from "@antelopejs/interface-dms/tenant-access";
import { z } from "zod";
import { Refusal } from "../refusal";

const FORBIDDEN = 403;

/** Who sent a request, and the workspace they work in. */
export interface Identity {
  member: { id: string; name: string };
  workspace: { id: string };
}

/** Where a request came from, for the history. */
export interface Origin {
  ip: string;
  userAgent?: string;
}

export function contextOf(
  rawRequest: IncomingMessage,
  rawResponse: ServerResponse,
): RequestContext {
  return {
    rawRequest,
    rawResponse,
    url: new URL(rawRequest.url ?? "/", "http://localhost"),
    routeParameters: {},
    response: new HTTPResult(),
  };
}

export async function originOf(context: RequestContext): Promise<Origin> {
  return {
    ip: await getClientIp(context),
    userAgent: context.rawRequest.headers["user-agent"],
  };
}

/** Who a member is and what they hold. */
type Access = Identity & { permissions: Set<string> };

const MOST_ACCESS_KEPT = 10_000;
const kept = new Map<string, { until: number; access: Promise<Access> }>();
let keptFor = 0;

/** The tables an access is read from. */
const ACCESS_TABLES = new Set([
  "users",
  "sessions",
  "agent_connections",
  "tenants",
  "tenant_members",
  "roles",
]);
/** The DMS writes when a member or their agent was last seen, which changes nothing they may do. */
const LAST_SEEN = new Set(["lastActiveAt", "lastUsedAt", "updatedAt"]);

function forgetWritten({ table, fields = [] }: WriteEvent): void {
  const isLastSeen =
    fields.length > 0 && fields.every((field) => LAST_SEEN.has(field));
  if (ACCESS_TABLES.has(table) && !isLastSeen) kept.clear();
}

/**
 * Keeps what the DMS said of a credential for `seconds`, instead of reading the
 * session, the member and the roles again on each request. A write to one of
 * them in this process forgets it at once. A member who signs out, or loses a
 * permission, through another server may act that much longer on this one.
 */
export function keepAccessFor(seconds: number): void {
  keptFor = seconds * 1000;
  WriteObservers.unregister(forgetWritten);
  if (keptFor > 0) WriteObservers.register(forgetWritten);
}

/** The member a request is signed in as, as the DMS says now or said at most `keepAccessFor` ago. A refusal is never kept. */
export function identify(context: RequestContext): Promise<Access> {
  const { authorization } = context.rawRequest.headers;
  if (keptFor === 0 || !authorization) return readAccess(context);
  const now = performance.now();
  const known = kept.get(authorization);
  if (known && known.until > now) return known.access;
  kept.delete(authorization);
  const access = readAccess(context);
  kept.set(authorization, { until: now + keptFor, access });
  access.catch(() => {
    if (kept.get(authorization)?.access === access) kept.delete(authorization);
  });
  for (const oldest of kept.keys()) {
    if (kept.size <= MOST_ACCESS_KEPT) break;
    kept.delete(oldest);
  }
  return access;
}

/** The checks of a route of the DMS, in the same order. */
async function readAccess(context: RequestContext): Promise<Access> {
  try {
    const user = await authenticateRequestUser(context);
    const workspace = getRequestTenantId(context);
    const [member] = await Promise.all([
      GetModel(TenantMemberModel, workspace).getByUser(user._id),
      AssertTenantAccess(user._id, workspace),
    ]);
    if (!member && user.owner !== true)
      throw new Refusal(FORBIDDEN, "error.not_a_member");
    const permissions = await GetEffectiveUserPermissions(
      user,
      workspace,
      member?.roleIds ?? [],
      GetModel(RoleModel, workspace),
    );
    return {
      member: { id: user._id, name: user.name },
      workspace: { id: workspace },
      permissions,
    };
  } catch (error) {
    if (IsHTTPResult(error)) throw refusalOf(error);
    throw error;
  }
}

const Body = z.union([z.string(), z.record(z.string(), z.json())]);

function refusalOf(answer: HTTPResult): Refusal {
  const text = String(answer.getBody());
  const isJson = answer.getContentType().includes("json");
  const body = isJson ? Body.parse(JSON.parse(text)) : text;
  return new Refusal(answer.getStatus(), body);
}

/** The 403 of the DMS to a member who does not hold `permissionId`. */
export const missingPermission = (permissionId: string) =>
  new Refusal(FORBIDDEN, {
    message: "$dms.refusals.permissions.missing_permission",
    params: { permissionId },
  });
