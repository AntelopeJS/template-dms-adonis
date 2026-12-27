import { Controller, type ControllerClass } from "@antelopejs/interface-api";
import {
  DataController,
  RegisterDataController,
} from "@antelopejs/interface-data-api";
import {
  Access,
  AccessMode,
  Listable,
  Mandatory,
  ModelReference,
  Sortable,
} from "@antelopejs/interface-data-api/metadata";
import { Model } from "@antelopejs/interface-database-decorators";
import { DefaultDataTypes } from "@antelopejs/interface-dms/base/data-types/default-types";
import { Searchable } from "@antelopejs/interface-dms/base/searchable";
import {
  Column,
  TableViewRoutes,
} from "@antelopejs/interface-dms/base/table-view";
import { Vehicle, VehicleModel } from "./database";

const VEHICLES_API = "/api/fleet/vehicles";

@RegisterDataController()
class VehicleDataAPI extends DataController(
  Vehicle,
  {
    list: TableViewRoutes.List,
    get: TableViewRoutes.Get,
    new: TableViewRoutes.New,
    edit: TableViewRoutes.Edit,
    delete: TableViewRoutes.Delete,
  },
  Controller(VEHICLES_API),
) {
  @ModelReference()
  @Model(VehicleModel)
  declare model: VehicleModel;

  @Listable()
  @Access(AccessMode.ReadOnly)
  declare _id: string;

  @Searchable()
  @Listable()
  @Sortable()
  @Column({
    name: "Vehicle",
    type: new DefaultDataTypes.StringType({ maxLength: 60 }),
  })
  @Mandatory("new", "edit")
  @Access(AccessMode.ReadWrite)
  declare name: string;

  @Searchable()
  @Listable()
  @Column({
    name: "Plate",
    type: new DefaultDataTypes.StringType({ maxLength: 12 }),
  })
  @Mandatory("new", "edit")
  @Access(AccessMode.ReadWrite)
  declare plate: string;

  @Listable()
  @Sortable({ noIndex: true })
  @Column({
    name: "Kilometres",
    type: new DefaultDataTypes.NumberType({ min: 0 }),
  })
  @Mandatory("new", "edit")
  @Access(AccessMode.ReadWrite)
  declare kilometres: number;

  @Listable()
  @Sortable()
  @Column({
    name: "Status",
    filterable: true,
    type: new DefaultDataTypes.SelectType({
      items: [
        { value: "available", label: "Available", icon: "i-ph-check-circle" },
        { value: "workshop", label: "In the workshop", icon: "i-ph-wrench" },
      ],
    }),
  })
  @Mandatory("new", "edit")
  @Access(AccessMode.ReadWrite)
  declare status: string;
}

export type VehicleRow = {
  [Field in keyof VehicleDataAPI]: VehicleDataAPI[Field];
};

export const vehicleController: ControllerClass<VehicleRow> = VehicleDataAPI;
