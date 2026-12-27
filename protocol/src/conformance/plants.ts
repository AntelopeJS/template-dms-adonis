import type { PlantedEdit } from "./loader";

interface Plant {
  bug: string;
  edits: Record<"antelope" | "adonis", PlantedEdit>;
  /** The checks that must fail, and the only ones that may. */
  caughtBy: string[];
}

const onBothHosts = (edit: PlantedEdit): Plant["edits"] => ({
  antelope: edit,
  adonis: edit,
});

/**
 * The same bug in each host: in the published DMS on Antelope, in the slice on
 * Adonis, or in the code both load. The first is the hole of the 22 December prototype.
 */
export const PLANTS: Plant[] = [
  {
    bug: "a signed-out session keeps working",
    edits: {
      antelope: {
        file: "/dms/dist/implementations/dms-auth/token-session.js",
        find: "if (session?._id !== sessionId || session.userId !== String(user._id))",
        replace: "if (false)",
      },
      adonis: {
        file: "/protocol/dist/slice/auth.js",
        find: "if (session?.userId !== String(user._id))",
        replace: "if (false)",
      },
    },
    caughtBy: [
      "refuses the token of a session that signed out, before it expires",
    ],
  },
  {
    bug: "the table's routes skip the permission",
    edits: onBothHosts({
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
    edits: {
      antelope: {
        file: "/dms/dist/implementations/dms/page/payloads.js",
        find: ": { ...(0, access_1.redactPresentation)(info), hasAccess }",
        replace: ": { ...info, hasAccess }",
      },
      adonis: {
        file: "/protocol/dist/slice/pages.js",
        find: "...(!hasAccess && {",
        replace: "...(false && {",
      },
    },
    caughtBy: [
      "gives a member who may not open the page neither its name nor its blocks",
    ],
  },
  {
    bug: "the table ignores the search",
    edits: {
      antelope: {
        file: "/dms/dist/implementations/dms-base/search-route.js",
        find: "if (searchValue.length >= exports.MIN_SEARCH_LENGTH)",
        replace: "if (false)",
      },
      adonis: {
        file: "/protocol/dist/slice/table.js",
        find: "search.length >= MIN_SEARCH_LENGTH &&",
        replace: "false &&",
      },
    },
    caughtBy: ["searches the searchable columns and filters on a value"],
  },
  {
    bug: "the page accepts a negative mileage",
    edits: onBothHosts({
      file: "/protocol/dist/page/controller.js",
      find: "NumberType({ min: 0 })",
      replace: "NumberType({})",
    }),
    caughtBy: [
      "refuses with 400 a value the column does not accept, and writes nothing",
    ],
  },
  {
    bug: "the server lets every protocol version in",
    edits: onBothHosts({
      file: "/protocol/dist/protocol/version.js",
      find: "return major !== undefined && major === majorOf(exports.PROTOCOL_VERSION);",
      replace: "return true;",
    }),
    caughtBy: [
      "serves its own protocol major and refuses another with 412 on every call",
    ],
  },
];
