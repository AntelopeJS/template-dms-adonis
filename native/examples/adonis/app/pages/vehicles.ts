import { definePage } from "@antelopejs/host/pages";

export const vehicles = definePage({
  id: "fleet.vehicles",
  name: "Vehicles",
  description: "Every vehicle, its mileage and whether it can leave.",
  icon: "i-ph-truck",
  order: 1,
  section: { name: "Fleet", icon: "i-ph-truck", order: 1 },
  table: {
    url: "/api/fleet/vehicles",
    title: "name",
    searchPlaceholder: "Search a vehicle or a plate",
    export: true,
    history: ["name", "plate", "kilometres", "status"],
    columns: {
      name: {
        type: "text",
        label: "Vehicle",
        max: 60,
        required: true,
        search: true,
        sort: true,
      },
      plate: {
        type: "text",
        label: "Plate",
        max: 12,
        required: true,
        search: true,
      },
      kilometres: {
        type: "number",
        label: "Kilometres",
        integer: true,
        min: 0,
        max: 9_999_999,
        required: true,
        sort: true,
      },
      status: {
        type: "choice",
        label: "Status",
        required: true,
        sort: true,
        filter: true,
        choices: [
          { value: "available", label: "Available", icon: "i-ph-check-circle" },
          { value: "workshop", label: "In the workshop", icon: "i-ph-wrench" },
        ],
      },
    },
  },
});
