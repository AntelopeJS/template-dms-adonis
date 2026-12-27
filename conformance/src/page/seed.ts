import { randomBytes } from "node:crypto";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { Hook, RegisterHook } from "@antelopejs/interface-dms/hooks";
import { UserModel } from "@antelopejs/interface-dms/auth/db";
import { DEFAULT_TENANT_ID } from "@antelopejs/interface-dms/constants";
import {
  RoleModel,
  TenantMemberModel,
  TenantModel,
} from "@antelopejs/interface-dms/db";

/** The one password of the accounts, chosen by whoever starts the host. */
export const PASSWORD_VARIABLE = "CONFORMANCE_PASSWORD";

const TABLE = "fleet.vehicles.table";

/** A second workspace, for the applications that keep the rows of each apart. */
export const NORTH = "north";

/** A permission counts only with every id above it: the category, the page, the table. */
const READS_FLEET = [
  "fleet",
  "fleet.vehicles",
  TABLE,
  `${TABLE}.list`,
  `${TABLE}.view`,
];

/** The accounts of the trial; `permissions` is what their only role grants. */
export const DEMO_ACCOUNTS = {
  owner: { email: "owner@fleet.test", name: "Olivia Owner", owner: true },
  editor: {
    email: "editor@fleet.test",
    name: "Eddy Editor",
    role: "Fleet editor",
    permissions: [...READS_FLEET, `${TABLE}.edit`],
  },
  viewer: {
    email: "viewer@fleet.test",
    name: "Vera Viewer",
    role: "Fleet viewer",
    permissions: READS_FLEET,
  },
  outsider: {
    email: "outsider@fleet.test",
    name: "Oscar Outsider",
    role: "No fleet",
    permissions: [],
  },
};

type DemoAccount = {
  email: string;
  name: string;
  owner?: boolean;
  role?: string;
  permissions?: string[];
};

async function joinWorkspace(
  workspace: string,
  userId: string,
  account: DemoAccount,
): Promise<void> {
  const roleIds = account.role
    ? await GetModel(RoleModel, workspace).insert({
        name: account.role,
        permissions: account.permissions ?? [],
      })
    : [];
  await GetModel(TenantMemberModel, workspace).insert({
    userId,
    roleIds,
    isTenantOwner: account.owner ?? false,
    invitedBy: null,
  });
}

async function seedAccount(
  account: DemoAccount,
  password: string,
): Promise<void> {
  const users = GetModel(UserModel);
  const userId = account.email;
  const now = new Date();
  const user = UserModel.fromPlainData({
    _id: userId,
    name: account.name,
    email: account.email,
    createdAt: now,
    updatedAt: now,
    isValidated: true,
    authKey: randomBytes(32).toString("hex"),
    owner: account.owner ?? false,
    language: "en",
  });
  await user.setHashAsync("password", password);
  try {
    await users.insert(user);
  } catch (error) {
    if (!(await users.get(userId))) throw error;
    return;
  }
  await joinWorkspace(DEFAULT_TENANT_ID, userId, account);
}

/** Writes the demo accounts a database does not hold yet; the vehicles are a fixture of their table. */
async function seedAccounts(): Promise<void> {
  const password = process.env[PASSWORD_VARIABLE];
  if (!password) throw new Error(`${PASSWORD_VARIABLE} is not set`);
  for (const account of Object.values(DEMO_ACCOUNTS))
    await seedAccount(account, password);
}

/** The second workspace, where the owner and the editor work too. */
async function seedNorth(): Promise<void> {
  const tenants = GetModel(TenantModel);
  const now = new Date();
  const north = { _id: NORTH, name: "North", createdAt: now, updatedAt: now };
  try {
    await tenants.insert(north);
  } catch (error) {
    if (!(await tenants.get(NORTH))) throw error;
    return;
  }
  const { owner, editor } = DEMO_ACCOUNTS;
  for (const account of [owner, editor])
    await joinWorkspace(NORTH, account.email, account);
}

export function seedOnFirstStart(hasNorth: boolean): void {
  RegisterHook(Hook.DATABASE_INITIALIZED, async () => {
    await seedAccounts();
    if (hasNorth) await seedNorth();
    return undefined;
  });
}
