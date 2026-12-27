# Pages of an application, shown by the DMS

The application writes its pages, its tables and its business code in its own framework, with its own ORM and database. The DMS keeps sign-in, roles, settings, its modules and the dashboard. This file describes what goes between the two. It is an experiment: nothing here is published.

## Two ways to run

| The application is in | The DMS runs                               | The SDK calls it |
| --------------------- | ------------------------------------------ | ---------------- |
| JavaScript            | In the same process, through `module-host` | As functions     |
| Another language      | Beside it, in a small Node server          | Over HTTP        |

The page description, the routes and the rules are the same in both.

## A page is JSON

`src/page.ts` holds its schema. A page names its menu section, its table, the address of the table, and the columns. A column is a `text`, a `number` or a `choice`. The Python package has the same fields.

The id, such as `fleet.vehicles`, gives the page's address (`/fleet/vehicles`) and the root of its permissions (`fleet.vehicles.table.edit`). They are the ids a page written with AntelopeJS has, so existing roles keep working.

## The dashboard calls the application

The browser reaches these addresses under the `url` of the table. No request goes through a route of the DMS.

| Action   | Call                      | Answer                                        | Permission |
| -------- | ------------------------- | --------------------------------------------- | ---------- |
| `list`   | `GET <url>/list`          | `{ results, total, offset, limit }`           | `list`     |
| `get`    | `GET <url>/get?id=`       | The row, or 404                               | `view`     |
| `create` | `POST <url>/new`          | The row                                       | `add`      |
| `update` | `PUT <url>/edit?id=`      | The row, or 404                               | `edit`     |
| `delete` | `DELETE <url>/delete?id=` | `{ deleted }`. `id` may appear several times. | `delete`   |

`list` and `get` are required. The dashboard hides the buttons of the actions the application has no route for.

`list` reads `search`, `filter_<column>=<mode>:<value>`, `sortKey`, `sortDirection`, `offset`, `limit` and `ids`. The SDK refuses with 400 a column that is not sortable, or a comparison its type does not have.

## What the SDK does on each request

1. It refuses with 412 a dashboard of another protocol major.
2. It asks the DMS who the member is, which workspace they work in, and what they may do. It refuses with 401 or 403.
3. It checks the values against the columns. A field the page does not show is refused with 400.
4. It runs the route of the application.
5. After the transaction commits, it reports each row written: who, what, before and after.

In JavaScript, step 2 reads the session, the member and the roles on each request. With `keepsAccessFor: 10`, the application keeps the answer for 10 seconds, as a Python application always does. The page then runs as fast as a route written by hand, and a member who signs out, or loses a permission, may act for 10 more seconds.

The helper of each ORM adds the workspace to every query. It also refuses to save a row of another workspace, when a query forgot it.

## The application refuses to start

It stops with a message when a route under the address of a table has no check, when it checks another action than its address says, or when `list` or `get` is missing. A route that reaches these addresses through a parameter, such as `/api/:any/list`, is not seen.

## The calls of an application beside the DMS

Each carries `x-dms-app: <name>:<key>`. The DMS has the key of each application in its configuration. The key opens no member's session.

| Call                       | Body                              | Answer                                                               |
| -------------------------- | --------------------------------- | -------------------------------------------------------------------- |
| `PUT /dms/native/pages`    | `[{ page, offered }]`             | `{ registered }`. The same pages again change nothing.               |
| `POST /dms/native/access`  | `{ page, authorization }`         | `{ member, workspace, actions }`, or `{ refusal: { status, body } }` |
| `POST /dms/native/changes` | `[{ key, change }]`, `key` a UUID | `{ recorded }`. A key already received is not recorded again.        |

The DMS answers 403 to an unknown key, 404 to a page it does not know, and 409 to a page another application added. After a 404 the application sends its pages again. It also sends them every 5 seconds, so they return after the DMS restarts.

The application keeps an accepted answer of `access` for 10 seconds at most. A member who signs out, or loses a permission, may therefore act for 10 more seconds.

When the DMS does not answer:

- A member already accepted keeps working until those 10 seconds end. Then the application answers 503.
- A write succeeds. Its report waits in memory and is sent again each second.
- A report is lost when the application stops before it is sent, or when more than 10,000 wait.

The application passes every address it has no route for to the DMS, so the dashboard needs one address only. It never passes `/dms/native`.
