import type {} from "@antelopejs/interface-database";
import {
  BasicDataModel,
  Field,
  Fixture,
  Index,
  RegisterTable,
  Table,
} from "@antelopejs/interface-database-decorators";

export const FLEET_SCHEMA = "fleet";
const VEHICLES = "vehicles";

@Fixture(() => [
  {
    name: "Van 12",
    plate: "1-ABC-234",
    kilometres: 93_000,
    status: "available",
  },
  {
    name: "Truck 3",
    plate: "1-DEF-567",
    kilometres: 171_000,
    status: "workshop",
  },
  {
    name: "Van 7",
    plate: "2-GHI-890",
    kilometres: 50_500,
    status: "available",
  },
])
@RegisterTable(VEHICLES, FLEET_SCHEMA)
export class Vehicle extends Table {
  @Field("string") declare _id: string;
  @Index() @Field("string") declare name: string;
  @Field("string") declare plate: string;
  @Field("number") declare kilometres: number;
  @Index() @Field("string") declare status: string;
}

export class VehicleModel extends BasicDataModel(Vehicle, VEHICLES) {}
