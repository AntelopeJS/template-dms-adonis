import { DefaultLayout } from "@antelopejs/interface-dms/base/layouts";
import { TableView } from "@antelopejs/interface-dms/base/table-view";
import {
  PageController,
  RegisterPage,
  RootCategory,
} from "@antelopejs/interface-dms/page";
import { vehicleController } from "./controller";

const fleetCategory = RootCategory("fleet", {
  displayName: "Fleet",
  icon: "i-ph-truck",
  order: 1,
});

@RegisterPage()
export class PageVehicles extends PageController(
  "vehicles",
  {
    displayName: "Vehicles",
    description: "Every vehicle, its mileage and whether it can leave.",
    icon: "i-ph-truck",
    category: fleetCategory,
    order: 1,
  },
  DefaultLayout(),
) {
  static table = TableView(vehicleController, {
    caption: "Vehicles",
    labelKey: "name",
    searchPlaceholder: "Search a vehicle or a plate",
    defaultSort: { field: "name" },
    pageSize: 10,
    audit: { fields: "all" },
    formContainer: {
      type: "modal",
      size: "md",
      pages: {
        new: { displayName: "New vehicle" },
        edit: { displayName: "Edit the vehicle" },
      },
    },
    rowActions: { add: true, edit: true, delete: { isEnabled: true } },
  });
}
