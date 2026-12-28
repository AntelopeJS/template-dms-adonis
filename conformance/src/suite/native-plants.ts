import { NATIVE_HOSTS, type NativeHostName } from "./host";
import type { PlantedEdit } from "./loader";

type Edits = Record<NativeHostName, PlantedEdit>;

interface NativePlant {
  bug: string;
  /** A host without the code of the bug has no edit. */
  edits: Partial<Edits>;
  /** The checks that must fail, and the only ones that may. */
  caughtBy: string[];
}

/** AdonisJS and NestJS run the same file of the SDK, and Python its own. */
const inSdk = (javascript: PlantedEdit, python: PlantedEdit): Edits => ({
  "native-adonis": javascript,
  "native-nest": javascript,
  "native-python": python,
});

const everywhere = (edit: PlantedEdit) => inSdk(edit, edit);

const ORM = {
  adonis: "/host-adonis/dist/lucid.js",
  nest: "/native/dist/src/typeorm.js",
  python: "dms_native/sqlalchemy.py",
};

/** The helper of each ORM reads the rows of every workspace. */
export const NO_WORKSPACE_FILTER: Edits = {
  "native-adonis": {
    file: ORM.adonis,
    find: "return page.table.shared",
    replace: "return true",
  },
  "native-nest": {
    file: ORM.nest,
    find: "return page.table.shared",
    replace: "return true",
  },
  "native-python": {
    file: ORM.python,
    find: "return rows if dms.page.table.shared else",
    replace: "return rows if True else",
  },
};

const NEVER_FORGETS: PlantedEdit = {
  file: "/host/dist/pages/bridge/access.js",
  find: "kept.clear()",
  replace: "undefined",
};

export const NATIVE_PLANTS: NativePlant[] = [
  {
    bug: "a signed-out session keeps working",
    edits: everywhere({
      file: "/dms/dist/implementations/dms-auth/token-session.js",
      find: "if (session?._id !== sessionId || session.userId !== String(user._id))",
      replace: "if (false)",
    }),
    caughtBy: [
      "refuses the token of a session that signed out, before it expires",
    ],
  },
  {
    bug: "the routes skip the permission",
    edits: inSdk(
      {
        file: "/host/dist/pages/dms.js",
        find: "if (!(await (0, permissions_1.HasPermission)(permissions, permissionId)))",
        replace: "if (false)",
      },
      {
        file: "dms_native/fastapi.py",
        find: 'if self.action not in access["actions"]:',
        replace: "if False:",
      },
    ),
    caughtBy: [
      "refuses the table itself with 403 to a member without the permission",
      "refuses with 403 the edit of a member who may only read, and writes nothing",
      "creates and deletes a row for a member who may, and for nobody else",
      "refuses a member at once when their role no longer grants the page",
      "exports the rows the member searched for, and only for who may export",
    ],
  },
  {
    bug: "the rows of every workspace are read",
    edits: NO_WORKSPACE_FILTER,
    caughtBy: [
      "sorts numbers as numbers, and counts every row past the page",
      "searches the searchable columns and filters on a value",
      "shows and changes the rows of the member's workspace alone",
      "exports the rows the member searched for, and only for who may export",
      "exports every row of the member's workspace, past the first page",
      "lets the AI agent of a member read, filter and compute on their rows alone",
    ],
  },
  {
    bug: "a write is reported before its transaction ends",
    edits: {
      "native-adonis": {
        file: ORM.adonis,
        find: "if (row.$trx)",
        replace: "if (false)",
      },
      "native-nest": {
        file: ORM.nest,
        find: "const written = this.open.get(queryRunner)?.at(-1);",
        replace: "const written = undefined;",
      },
      "native-python": {
        file: ORM.python,
        find: "held.append((inside, page, action, str(getattr(row, table.id)), getattr(row, WORKSPACE), change))",
        replace:
          "dms.changed(page, action, str(getattr(row, table.id)), getattr(row, WORKSPACE), **change)",
      },
    },
    caughtBy: [
      "records a write the application makes itself, and none that it undoes",
    ],
  },
  {
    bug: "the search reads % as any text",
    edits: inSdk(
      {
        file: "/host/dist/pages/rows.js",
        find: "/[\\\\%_]/g",
        replace: "/[\\\\]/g",
      },
      {
        file: ORM.python,
        find: "icontains(query.search, autoescape=True)",
        replace: "icontains(query.search)",
      },
    ),
    caughtBy: ["searches for the text as it is written, a % included"],
  },
  {
    bug: "a field the page does not show is let through",
    edits: inSdk(
      {
        file: "/host/dist/pages/rows.js",
        find: ".strictObject(Object.fromEntries(accepted))",
        replace: ".object(Object.fromEntries(accepted))",
      },
      {
        file: "dms_native/rows.py",
        find: '{name: "is not a column" for name in body if name not in columns}',
        replace: "{}",
      },
    ),
    caughtBy: ["refuses a field the page does not show, and writes nothing"],
  },
  {
    bug: "a kept access outlives the sign-out and the role",
    edits: {
      "native-adonis": NEVER_FORGETS,
      "native-nest": NEVER_FORGETS,
    },
    caughtBy: [
      "refuses the token of a session that signed out, before it expires",
      "refuses a member at once when their role no longer grants the page",
    ],
  },
  {
    bug: "the export skips its permission",
    edits: everywhere({
      file: "/host/dist/pages/bridge/export.js",
      find: '["list", "export"]',
      replace: '["list"]',
    }),
    caughtBy: [
      "exports the rows the member searched for, and only for who may export",
    ],
  },
  {
    bug: "the export stops at its first page",
    edits: everywhere({
      file: "/host/dist/pages/bridge/export.js",
      find: "results.length === 0 || read >= total",
      replace: "true",
    }),
    caughtBy: [
      "exports every row of the member's workspace, past the first page",
    ],
  },
];

/** The route that deletes, in the application itself. */
const DELETE_CHECK: Edits = {
  "native-adonis": {
    file: "/native/examples/adonis/start/routes.ts",
    find: 'can(vehicles, "delete")',
    replace: "() => undefined",
  },
  "native-nest": {
    file: "/native/dist/examples/nest/vehicles.controller.js",
    find: '(0, nest_1.Can)(vehicles_page_1.vehicles, "delete")',
    replace: "() => undefined",
  },
  "native-python": {
    file: "main.py",
    find: 'can(dms, vehicles, "delete")',
    replace: "Depends(lambda: None)",
  },
};

/** Mistakes of an application that must stop it from starting, and what it says. */
export const REFUSED_STARTS = NATIVE_HOSTS.flatMap((name) => {
  const unchecked = DELETE_CHECK[name];
  const wrong = unchecked.find.replace(/(['"])delete\1/, "$1list$1");
  return [
    {
      name,
      mistake: "a route without a check",
      edit: unchecked,
      says: /DELETE \/api\/fleet\/vehicles\/delete is open to everyone/,
    },
    {
      name,
      mistake: "a route that checks another action",
      edit: { ...unchecked, replace: wrong },
      says: /DELETE \/api\/fleet\/vehicles\/delete checks "list"/,
    },
  ];
});
