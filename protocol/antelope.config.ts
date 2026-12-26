/**
 * Read by `ajs dms build` and `ajs dms start` only: the dashboard of the trial, the published DMS
 * frontend and the protocol check. One build serves both hosts; `DMS_API_BASE_URL` picks the host.
 * `DMS_DASHBOARD_PROTOCOL` starts it claiming another protocol version, to see it refused.
 */
export default {
  name: "dms-protocol-trial",
  modules: {
    "@antelopejs/dms": {
      source: { type: "local", path: "node_modules/@antelopejs/dms" },
      config: {
        homepage: "/fleet/vehicles",
        apiBaseUrl: process.env.DMS_API_BASE_URL,
        clientBaseUrl: process.env.DMS_CLIENT_BASE_URL,
      },
    },
    "dms-protocol-trial": {
      source: { type: "local", path: "." },
      config: { protocolVersion: process.env.DMS_DASHBOARD_PROTOCOL },
    },
  },
};
