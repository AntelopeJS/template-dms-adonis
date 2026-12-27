import type { User } from "@antelopejs/interface-dms/auth/db";
import type {
  RoleModel,
  TenantMemberModel,
} from "@antelopejs/interface-dms/db";
import type { PageInfo } from "@antelopejs/interface-dms/page";
import {
  GetEffectiveUserPermissions,
  GrantsEveryPermission,
  HasPermission,
  type Permission,
  type PermissionTree,
} from "@antelopejs/interface-dms/permissions";

const permissions = new Map<string, Permission>();

function permissionTree(): Record<string, PermissionTree> {
  const root: PermissionTree = { children: {} };
  for (const permission of permissions.values()) {
    let node = root;
    for (const part of permission.id.split("."))
      node = node.children[part] ??= { children: {} };
    node.data = permission;
  }
  return root.children;
}

/** The `interface-dms/permissions` contract. The rule that reads them stays the contract's own. */
export const permissionsImplementation = {
  internal: {
    RegisterPermission: {
      register: (id: string, permission: Permission) => {
        permissions.set(id, permission);
      },
      unregister: (id: string) => {
        permissions.delete(id);
      },
    },
  },
  GetPermission: (id: string) => permissions.get(id),
  GetPermissions: permissionTree,
};

/** A caller, as every access question of one request sees them. */
export interface Caller {
  user: User | undefined;
  permissions: Set<string>;
}

export async function readCaller(
  user: User | undefined,
  members: TenantMemberModel,
  roles: RoleModel,
  tenantId: string,
): Promise<Caller> {
  if (!user) return { user, permissions: new Set() };
  const member = await members.getByUser(user._id);
  return {
    user,
    permissions: await GetEffectiveUserPermissions(
      user,
      tenantId,
      member?.roleIds ?? [],
      roles,
    ),
  };
}

type GuardedEntry = Pick<PageInfo, "fullId"> &
  Partial<
    Pick<PageInfo, "permission" | "publicAccess" | "authOnly" | "ownerOnly">
  >;

function permissionIdOf({ permission, fullId }: GuardedEntry): string {
  if (!permission) return fullId;
  return "permissionId" in permission
    ? (permission.permissionId ?? fullId)
    : permission.id || fullId;
}

export async function canOpen(
  caller: Caller,
  entry: GuardedEntry,
): Promise<boolean> {
  if (!caller.user) return entry.publicAccess === true;
  if (GrantsEveryPermission(caller.permissions)) return true;
  if (entry.ownerOnly) return false;
  if (entry.authOnly) return true;
  return HasPermission(caller.permissions, permissionIdOf(entry));
}
