# The DMS wire protocol, version 1.0

The dashboard and the server exchange HTTP requests and JSON. This version covers what the trial serves: sign-in, the menu, a page, a table, and its permission. `src/protocol/version.ts` holds the number. `src/conformance` checks a host against it.

## The number is `major.minor`

- The major changes when a dashboard or a server of the previous version would misread the new one: a route or a field is removed or renamed, its type or meaning changes, or a call becomes required.
- The minor changes when something is added that the other side can ignore: a route, an optional field, or an optional query parameter.

A block's options are outside this number. A page names each block's component, and the package that ships the component defines its options.

## A dashboard names its version in two places

- A browser request to `/dms/**` or `/api/**` carries the header `x-dms-ui-protocol: 1.0`. The dashboard's own server relays a browser header it does not know only when its name starts with `x-dms-ui-`.
- Before the first page draws, the dashboard's server asks `GET /dms/protocol?dashboard=1.0`. Its render drops `x-dms-ui-*` headers, so this call uses the query.

`GET /dms/protocol` without a version answers `{ "version": "1.0" }`.

## The server decides when the versions disagree

| The dashboard names                | A server that speaks 1.0                                                                            |
| ---------------------------------- | --------------------------------------------------------------------------------------------------- |
| `1.0`, or another minor of major 1 | Serves the request.                                                                                 |
| Another major, such as `2.0`       | Answers 412, runs nothing, and writes nothing.                                                      |
| Text that is no version            | Answers 412, runs nothing, and writes nothing.                                                      |
| No version                         | Serves the request. A dashboard older than the protocol, a script, and a health check keep working. |

The refusal covers every route the server has, sign-in and writes included. A path without a route stays a 404. The body of the refusal names both versions:

```json
{ "code": "dms_protocol_mismatch", "server": "1.0", "dashboard": "2.0" }
```

After a refusal, the dashboard replaces the page with "This dashboard does not match its server", the two versions, and a **Reload** button. This screen appears in two cases:

- The versions disagree when the page loads.
- The server moved to another major while a tab stayed open. The next request of the tab that is refused shows the screen.

A server that has no `/dms/protocol` route is older than the protocol. The dashboard draws its pages as it did before.

## The calls of version 1.0

| Call                                                                   | What it answers                                                   |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `GET /dms/protocol`                                                    | The server's version                                              |
| `GET /api/system-state`, `GET /api/onboarding/informations`            | Whether the installation is set up                                |
| `POST /api/auth/login`, `/refresh`, `/logout`, and `GET /api/auth/me`  | The session and its member                                        |
| `GET /dms/sitelayout`                                                  | The menu, with only the names the member may see                  |
| `GET /dms/permissions`                                                 | The permissions of the member                                     |
| `GET /dms/page?path=`                                                  | The page: its route, its blocks, and the actions the member holds |
| `GET <table>/list`, `/get`, `POST /new`, `PUT /edit`, `DELETE /delete` | The rows, each route behind its own permission                    |

The dashboard also calls `/api/realtime/connection`, `/dms/pages/settings/user/notifications/counts`, `/dms/modules-listing`, `/dms/store/listing`, and `/dms/frontend/ready`. Version 1.0 does not require them. The AdonisJS host answers 404 to each, and the page still loads, sorts, and saves.
