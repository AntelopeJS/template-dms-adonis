/**
 * Read by `ajs dms build` and `ajs dms start` only: the published dashboard and its protocol check.
 * One build serves both hosts; `DMS_API_BASE_URL` picks the host. `DMS_DASHBOARD_PROTOCOL` starts it
 * claiming another protocol version, to see it refused.
 */
export default {
  name: "dms-conformance",
  modules: {
    "@antelopejs/dms": {
      source: { type: "local", path: "node_modules/@antelopejs/dms" },
      config: {
        homepage: "/fleet/vehicles",
        apiBaseUrl: process.env.DMS_API_BASE_URL,
        clientBaseUrl: process.env.DMS_CLIENT_BASE_URL,
      },
    },
    "dms-conformance": {
      source: { type: "local", path: "." },
      config: { protocolVersion: process.env.DMS_DASHBOARD_PROTOCOL },
    },
  },
};
