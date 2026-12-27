import { RegisterSchema } from "@antelopejs/interface-database-decorators";
import { Hook, RegisterHook } from "@antelopejs/interface-dms/hooks";
import { FLEET_SCHEMA } from "./database";
import { seedAccounts } from "./seed";
import "./page";

/** The one module every host loads: nothing in this folder names a host. */
export function construct(): void {
  RegisterHook(Hook.DATABASE_INITIALIZED, async () => {
    await RegisterSchema(FLEET_SCHEMA);
    await seedAccounts();
    return undefined;
  });
}
