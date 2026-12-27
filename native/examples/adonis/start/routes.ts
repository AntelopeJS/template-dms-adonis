import router from "@adonisjs/core/services/router";
import { can, serveDmsPages } from "dms-native/adonis";
import { vehicles } from "../app/pages/vehicles.js";

const VehiclesController = () =>
  import("../app/controllers/vehicles_controller.js");
const OwnController = () => import("../app/controllers/own_controller.js");

router
  .group(() => {
    router.get("list", [VehiclesController, "list"]).use(can(vehicles, "list"));
    router.get("get", [VehiclesController, "get"]).use(can(vehicles, "get"));
    router
      .post("new", [VehiclesController, "create"])
      .use(can(vehicles, "create"));
    router
      .put("edit", [VehiclesController, "update"])
      .use(can(vehicles, "update"));
    router
      .delete("delete", [VehiclesController, "delete"])
      .use(can(vehicles, "delete"));
  })
  .prefix("/api/fleet/vehicles");

router.post("/own/service/:id", [OwnController, "service"]);
router.get("/own/listed", [OwnController, "listed"]);
router.post("/own/undone/:id", [OwnController, "undone"]);

await serveDmsPages(router, [vehicles], {
  keepsAccessFor: Number(process.env.DMS_KEEPS_ACCESS_FOR ?? 0),
});
