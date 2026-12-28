# The host contract

The DMS is a set of AntelopeJS modules. A host is the process that runs them. AntelopeJS is one host. This package, `@antelopejs/host`, makes any Node server another: it needs no `@antelopejs/core` and no `@antelopejs/api`. `@antelopejs/host-adonis` uses it in AdonisJS, and `conformance/src/hosts/dms-nest-module.ts` in NestJS on Express.

A module never names its host. It asks for five things through `@antelopejs/interface-api` and `@antelopejs/interface-core`, and `src/contract.ts` answers them.

| Part                | What the modules ask                                                            | AntelopeJS answers with | AdonisJS answers with                   |
| ------------------- | ------------------------------------------------------------------------------- | ----------------------- | --------------------------------------- |
| Routes              | Register and remove an address, read and replace the CORS origins               | `@antelopejs/api`       | `src/routing`, on AdonisJS's own port   |
| Start and stop      | Five steps per module, and the events around them                               | `@antelopejs/core`      | `src/modules`                           |
| Configuration       | One object per module, given to `construct`                                     | `antelope.config.ts`    | `config/dms.ts`                         |
| Realtime            | A response that stays open                                                      | The API server's stream | The stream of the Node response         |
| Runtime information | Development or production, the project folder, the modules that run, the logger | `@antelopejs/core`      | The AdonisJS application and its logger |

`conformance/` runs the same modules on every host and compares the answers.

## A host reads a request the way `@antelopejs/api` does

- The path is matched segment by segment, as it was sent. A fixed segment wins over a parameter, and a parameter wins over `::rest`.
- Each path parameter is decoded once, after the segments matched. An encoded `/` stays inside its parameter. A malformed escape, such as `%E9`, reaches the route as sent.
- The route reads the body itself. A framework that parses bodies must hand over the request before its parser runs.
- Modules add and remove routes while they run, such as the webhook of an automation. The framework asks `serves()` for each request. It cannot copy the addresses once at start.
- A guard on a controller's class runs before each of its routes. `@antelopejs/interface-api` keeps it with the controller's properties, under a symbol. A host that reads only the named properties lets every signed-in member in.
- `prefix` routes run before the handler, from the highest priority down, and one that answers ends the request. `postfix` routes run after it. `monitor` routes see a copy of every answer, a 404 included, and change nothing.
- A thrown `HTTPResult` is the answer. A `SyntaxError` while a parameter is read is a 400. Any other error is a 500.
- `HEAD` runs the `GET` route and sends no body.

## Modules start and stop together

1. The host loads each module after the modules it calls. It refuses to start when a required interface has no module that implements it, and when an interface package is installed twice, by the modules or by the application. Calls to an optional interface without a provider fail at once.
2. Every `construct` runs with the module's configuration, then every `start`, then `ModulesStarted` is sent. When a module fails, those already up are stopped and the start fails.
3. On stop, new requests get a 503 and `ModulesStopping` is sent. The running requests and each module's `drain` have 5 seconds together.
4. Each `stop` and then each `destroy` runs, a module before the ones it calls. One that fails is logged and holds none of the others back.
5. The answers still open are cut, so the server can close.

The server calls `stop()` before it closes its own port. AdonisJS waits for every connection when it closes, and a realtime connection ends only when the DMS stops.

## What this host does not do

A call that nothing answers would wait for ever, so these fail at once, with a message the module store shows to the owner.

| Call                                                                                          | Who makes it            |
| --------------------------------------------------------------------------------------------- | ----------------------- |
| `LoadModule`, `StopModule`, `DestroyModule`                                                   | The module store        |
| `SaveModuleDeclaration`, `RemoveModuleDeclaration`                                            | The module store        |
| `StartModule`, `ReloadModule`, `HoldReloads`, `ReleaseReloads`, `Listen`, `RegisterDevServer` | No published DMS module |

A websocket route is refused when it registers. No published DMS module has one.

The module store lists the modules and what `config/dms.ts` declares. It cannot install, update or remove one. On AntelopeJS it can, in development only: the DMS refuses it with 403 elsewhere. To serve it, a host must install a package, load new code beside the old, and remove everything a module registered when it goes. `@antelopejs/core` does this with its own package cache, module isolation and reload queue. In an AdonisJS application, `pnpm add`, a line in `config/dms.ts` and a restart have the same result.

## A module from npm is marked npm

This host marks a module local when `config/dms.ts` gives it a `path`, and npm otherwise, as an `ajs` project does. The runtime that AntelopeJS embeds in another server (`createRuntime`) marks every module local. Two places show the difference:

- The module store says npm where the embedded runtime says Local.
- The API console opens on the routes of the local modules, so it counts fewer. With every route shown, a choice in its settings, both hosts list the same ones.
