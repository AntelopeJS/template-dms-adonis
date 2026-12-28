import { FRAMEWORKS, type HostName, HOSTS } from "./host";
import type { PlantedEdit } from "./loader";
import { DECODES_PARAMETERS, GUARDS_CLASS } from "./request-checks";

interface Plant {
  bug: string;
  /** Where the bug goes in each host that can have it. */
  edits: Array<[HostName, PlantedEdit]>;
  /** The checks that must fail, and the only ones that may. */
  caughtBy: string[];
}

/** Every host runs this file, so each gets the bug. */
const onEveryHost = (edit: PlantedEdit): Plant["edits"] =>
  HOSTS.map((name) => [name, edit]);

/** `@antelopejs/host` runs this file, so each framework gets the bug. */
const onFrameworks = (edit: PlantedEdit): Plant["edits"] =>
  FRAMEWORKS.map((name) => [name, edit]);

export const PLANTS: Plant[] = [
  {
    bug: "a signed-out session keeps working",
    edits: onEveryHost({
      file: "/dms/dist/implementations/dms-auth/token-session.js",
      find: "if (session?._id !== sessionId || session.userId !== String(user._id))",
      replace: "if (false)",
    }),
    caughtBy: [
      "refuses the token of a session that signed out, before it expires",
    ],
  },
  {
    bug: "the table's routes skip the permission",
    edits: onEveryHost({
      file: "/interface-dms/dist/base/table-view/internal/auth.js",
      find: "if (!(await (0, permissions_1.HasAnyPermission)(permissions, required)))",
      replace: "if (false)",
    }),
    caughtBy: [
      "refuses the table itself with 403 to a member without the permission",
      "refuses with 403 the edit of a member who may only read, and writes nothing",
    ],
  },
  {
    bug: "the menu names pages the member may not open",
    edits: onEveryHost({
      file: "/dms/dist/implementations/dms/page/payloads.js",
      find: ": { ...(0, access_1.redactPresentation)(info), hasAccess }",
      replace: ": { ...info, hasAccess }",
    }),
    caughtBy: [
      "gives a member who may not open the page neither its name nor its blocks",
    ],
  },
  {
    bug: "the table ignores the search",
    edits: onEveryHost({
      file: "/dms/dist/implementations/dms-base/search-route.js",
      find: "if (searchValue.length >= exports.MIN_SEARCH_LENGTH)",
      replace: "if (false)",
    }),
    caughtBy: ["searches the searchable columns and filters on a value"],
  },
  {
    bug: "the page accepts a negative mileage",
    edits: onEveryHost({
      file: "/conformance/dist/page/controller.js",
      find: "NumberType({ min: 0 })",
      replace: "NumberType({})",
    }),
    caughtBy: [
      "refuses with 400 a value the column does not accept, and writes nothing",
    ],
  },
  {
    bug: "the server lets every protocol version in",
    edits: onEveryHost({
      file: "/conformance/dist/protocol/version.js",
      find: "return major !== undefined && major === majorOf(exports.PROTOCOL_VERSION);",
      replace: "return true;",
    }),
    caughtBy: [
      "serves its own protocol major and refuses another with 412 on every call",
    ],
  },
  {
    bug: "a path parameter reaches the route encoded",
    edits: [
      ...onFrameworks({
        file: "/host/dist/routing/route-table.js",
        find: "return decodeURIComponent(value);",
        replace: "return value;",
      }),
    ],
    caughtBy: [DECODES_PARAMETERS],
  },
  {
    bug: "the guard of a class never runs",
    edits: [
      ...onFrameworks({
        file: "/host/dist/routing/invoke-route.js",
        find: "Reflect.ownKeys(properties)",
        replace: "Object.keys(properties)",
      }),
      [
        "antelope",
        {
          file: "/api/dist/implementations/api/index.js",
          find: "return [...Object.entries(table), ...symbols];",
          replace: "return Object.entries(table);",
        },
      ],
    ],
    caughtBy: [
      GUARDS_CLASS,
      "automation: answers the webhook of a procedure while it is on, and keeps the run",
      "database: shows the rows of a table to the owner alone",
    ],
  },
  {
    bug: "CORS answers before a module may",
    edits: [
      ...onFrameworks({
        file: "/host/dist/routing/http-routes.js",
        find: "priority: interface_api_1.HandlerPriority.HIGHEST,",
        replace: "priority: interface_api_1.HandlerPriority.HIGHEST - 2,",
      }),
      [
        "antelope",
        {
          file: "/api/dist/middlewares/cors.js",
          find: '"any", "/", interface_api_1.HandlerPriority.HIGHEST)',
          replace: '"any", "/", interface_api_1.HandlerPriority.HIGHEST - 2)',
        },
      ],
    ],
    caughtBy: [
      "lang: serves the texts the owner writes to a page of any origin",
    ],
  },
  {
    bug: "a prefix that answers does not stop the request",
    edits: [
      ...onFrameworks({
        file: "/host/dist/routing/http-routes.js",
        find: 'if (await this.runAround("prefix", selected, context))\n            return;',
        replace: 'await this.runAround("prefix", selected, context);',
      }),
      [
        "antelope",
        {
          file: "/api/dist/server.js",
          find: "if (prefixResult || !selectedHandler) {",
          replace: "if (!selectedHandler) {",
        },
      ],
    ],
    caughtBy: [
      "serves its own protocol major and refuses another with 412 on every call",
      "runs what surrounds a route in order, and stops at a prefix that answers",
    ],
  },
];
