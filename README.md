# `template-dms-adonis`

<div align="center">
<a href="https://discord.gg/g4pFt6eXqu"><img src="https://img.shields.io/badge/Discord-18181B?logo=discord&style=for-the-badge&color=000000" alt="Discord" data-illustration></a>
<a href="https://dms.antelopejs.com/docs/getting-started/adonisjs"><img src="https://img.shields.io/badge/Docs-18181B?style=for-the-badge&color=000000" alt="Documentation" data-illustration></a>
</div>

An AdonisJS application that runs the [AntelopeJS DMS](https://dms.antelopejs.com)
and its dashboard inside your own app. It ships the same content as [`template-dms-demo`](https://github.com/AntelopeJS/template-dms-demo):
an editorial home page and Helio, the complete back office of a fictional solar
installer, translated in English and French.

## What it does

- AdonisJS owns the process, with its HTTP server, signals, logger and
  configuration. The provider of `@antelopejs/host-adonis` starts and stops the DMS
  with it. The AntelopeJS runtime
  (`@antelopejs/core`) and its API server (`@antelopejs/api`) do not run.
- The DMS answers on the port of AdonisJS. The middleware of
  `@antelopejs/host-adonis` hands it the requests for its addresses. A route of your own at the same
  address wins.
- The DMS modules are ordinary npm dependencies, listed with their configuration
  in `config/dms.ts`. The public options of the modules whose dashboard frontend
  reads its config (`@antelopejs/dms`, `dms-saas`, `dms-marketing`) are in
  `providers/public_module_options.ts`, which `config/dms.ts` and
  `antelope.config.ts` share. `antelope.config.ts` tells `pnpm frontend:build`
  and `pnpm frontend:start` which installed modules ship a dashboard frontend,
  found in `package.json`, adds the demo module and gives each module those
  public options.
- The demo is a local AntelopeJS module in `demo/`, which `config/dms.ts` lists
  by its folder. `demo/src` holds its pages, MongoDB tables, sample data and
  controllers, `demo/content` the Markdown of its home page and
  `demo/frontend-vue` its frontend module and translations. It is a workspace
  package with its own TypeScript, lint and format configs, built to
  `demo/dist` by `pnpm install`, `pnpm dev` and `pnpm build`.
- Application code imports the interface packages, such as
  `@antelopejs/interface-dms`, and calls them. `start/routes.ts` has an example on
  `GET /dms/info`.
- The dashboard (`@antelopejs/dms-frontend`) is built against the DMS
  API and served on `:3001`.
- Loads `@antelopejs/dms` with `dms-api`, `dms-database`, `dms-automation`,
  `dms-saas`, `dms-lang`, `dms-media`, `dms-marketing` and `dms-mailing`, on
  MongoDB, `event-store-database`, `auth-jwt`, local file storage and
  nodemailer.

Prefer [`template-dms-demo`](https://github.com/AntelopeJS/template-dms-demo)
if you do not already have a Node.js app. There the `ajs` CLI owns the process
(**standalone** mode), the dashboard runs with hot reload, and the assistant and
its mockups are available (see [The assistant](#the-assistant)).

## Install

Create a project from this template:

```bash
npx @antelopejs/core project init my-app --template dms-adonis --pm pnpm
cd my-app
cp .env.example .env
node ace generate:key
```

`project init` copies the template and installs its dependencies. It leaves
the `antelope.config.ts` of the template as it is. The DMS modules are listed
in `config/dms.ts`.

You need the Node.js version that `.nvmrc` names, pnpm, and a MongoDB server on
`mongodb://localhost:27017` (`MONGODB_URL` in `.env`).

## Quick start

Start AdonisJS and the DMS:

```bash
pnpm dev
```

`pnpm dev` builds the demo module to `demo/dist` first. A change under
`demo/src` shows after you restart it.

AdonisJS and the DMS API both answer on `http://localhost:3333`. Check that the
DMS runs:

```bash
curl http://localhost:3333/dms/info
```

In a second terminal, while the backend runs, build and start the dashboard:

```bash
pnpm frontend:build
pnpm frontend:start
```

A fresh database has no account. Creating the administrator takes a setup
token: set `DMS_SETUP_TOKEN` in `.env` to a value of at least 16 characters
before you start `pnpm dev`. The `pnpm dev` terminal prints the address that
creates the administrator, without the token:

```text
[WARN] [DMS] No owner exists yet. To create it, open http://localhost:3001/onboarding?token=<DMS_SETUP_TOKEN>
```

Open that address with your token in place of `<DMS_SETUP_TOKEN>`. The first-run wizard creates the administrator; after that
the dashboard at `http://localhost:3001` shows the sign-in page, and the demo's
home page once you sign in. Each workspace gets its own Helio data the first
time it is used, and keeps it from then on. To get the sample data back, start
against an empty database. Set `HELIO_SIMULATORS=off` in the environment to
stop the live service desk and fleet monitoring simulators. The line
repeats at every start until an administrator exists. With `DMS_SETUP_TOKEN`
empty, development prints the token it generates in that address, and
production shows `<DMS_SETUP_TOKEN>` instead, so the wizard refuses every token
you type. Run
`pnpm frontend:build` again after you add or remove a DMS module.

`ajs dms dev` (hot reload of the dashboard) does not work here, because it needs
a backend started by `ajs project dev`. In production the server refuses the
development secrets of `.env`: before you deploy, give `DMS_JWT_SECRET`,
`DMS_HTML_RENDER_SECRET`, `DMS_BOOTSTRAP_SECRET` and `DMS_SESSION_SECRET` each a
value of its own, such as the output of `openssl rand -hex 32`.

The dashboard proves its calls to the DMS with a secret that `antelope.config.ts`
computes from `DMS_JWT_SECRET`. If the dashboard runs without that variable, on a
server of its own, give it the computed value. Otherwise a user who changes their
password or signs out their other sessions is signed out too, and sign-in with
GitHub or Google fails:

```bash
DMS_OAUTH_RELAY_SECRET=$(printf %s oauth-relay | openssl dgst -sha256 -hmac "<DMS_JWT_SECRET>" -r | cut -d' ' -f1)
```

To give the DMS the address of each visitor, add `trustedProxies: 1` to the
`auth` of `@antelopejs/dms` in `config/dms.ts`, and let only the
dashboard reach the DMS API. The 1 stands for the dashboard. Without this, the DMS
sees all visitors at the address of the dashboard.
[Client address behind proxies](https://dms.antelopejs.com/docs/shipping/configuration#client-address-behind-proxies)
covers the proxies in front of the dashboard, and other setups. Behind Cloudflare,
also set `DMS_COUNTRY_HEADER=CF-IPCountry` for the dashboard, so that a sign-in
from a new country sends an alert.

The `STRIPE_*` placeholders of `.env` boot `dms-saas` and let you browse every
page, in production too. Real keys are only needed for its billing flows.

Mail goes to a temporary [Ethereal](https://ethereal.email) test mailbox and
reaches no recipient. To send it for real, set
`SMTP_HOST`, and `SMTP_PORT` (587 by default), `SMTP_USER`, `SMTP_PASSWORD` and
`SMTP_FROM` where your server needs them. A production server without `SMTP_HOST`
warns about it at each start.

To run the production build, `pnpm build` writes it to `build/`, with the demo
module under `build/demo` and the DMS host under `build/host` and `build/host-adonis`:

```bash
pnpm build
cd build
pnpm install --prod --frozen-lockfile --ignore-scripts
cp ../.env .env
node bin/server.js
```

`--frozen-lockfile` installs the versions of `pnpm-lock.yaml`: without it, pnpm
resolves them again. `--ignore-scripts` skips the build scripts of the workspace
packages, which are already built. `pnpm build` leaves `.env` out of
`build/`, and the server refuses to start without its variables: copy it for a
local run, or set them in the environment of the deployment. The built server
runs in production, even with the `NODE_ENV=development` of a copied `.env`, so
replace the development secrets of `.env` before you copy it. To run it in another mode, set
`NODE_ENV` in the environment.

Set `FILE_STORAGE_PATH` to an absolute path outside `build/`, on a persistent disk.
Uploaded files are stored there, and `pnpm build` deletes `build/`. A production
server refuses to start without an absolute path. In development, files go to
`.antelope/file-storage` when it is empty.

## Documentation

- [Run the DMS inside AdonisJS](https://dms.antelopejs.com/docs/getting-started/adonisjs):
  the configuration of the DMS and its dashboard. Its set-up steps describe the
  embedded AntelopeJS runtime, which this template no longer uses.
- [The host contract](./host/HOST.md): what the DMS asks of the process it runs
  in, how AdonisJS answers it, and what it does not do.
- [Frontend CLI](https://dms.antelopejs.com/docs/frontend/cli/overview):
  `ajs dms build` and `ajs dms start`, and their environment variables.

## Compatibility

The versions this template runs are the ones it pins. `package.json` holds the
ranges of `@adonisjs/core`, `@antelopejs/dms` and `@antelopejs/dms-frontend`, and
of `@antelopejs/core`, which only provides the `ajs` command that builds the
dashboard, and `pnpm-lock.yaml` holds the versions CI tests.
`.nvmrc` names the Node.js version. CI tests only the AdonisJS major that
`@adonisjs/core` pins, AdonisJS 7, which needs Node.js 24 or later.

## The assistant

This template does not load `@antelopejs/dms-assistant`, the module that brings the AI assistant and its onboarding and replaces `@antelopejs/dms-ai` and `@antelopejs/dms-builder`. The assistant and the mockup viewer show in development builds of the dashboard only, the ones `ajs dms dev` serves, and this template serves a production build. Try them in [`template-dms`](https://github.com/AntelopeJS/template-dms) or [`template-dms-demo`](https://github.com/AntelopeJS/template-dms-demo).

There the assistant runs a coding agent, Claude Code or Codex, on your own subscription. You set it up in the dashboard. After you create the administrator account, the assistant's onboarding opens on its own. It finds a Claude Code login you already have, or walks you through signing in to Claude or Codex. The [AI assistant section of `template-dms`](https://github.com/AntelopeJS/template-dms#ai-assistant) covers Docker too.

The DMS MCP server is separate from the assistant and works here: `@antelopejs/dms` serves it while `pnpm dev` runs. The first `pnpm dev` writes `.mcp.json` and `.codex/config.toml`, which point the Claude Code and Codex sessions you open in the project at it. Both files are committed, as in `template-dms-demo`. They hold only the relative path of a launcher that every development start rewrites under `node_modules/.cache/dms/`, with no machine path and no secret. `pnpm test` starts the DMS in test, not in development, so it writes neither file. [MCP server](https://dms.antelopejs.com/docs/ai-and-claude-code/mcp-server) explains them.

## Coding agents

`pnpm install` runs `agent-skills sync`, which links the DMS agent skills of the
installed packages into `.claude/skills` and `.agents/skills`, for Claude Code and
Codex. This repository's `.claude/settings.json` also enables the
[AntelopeJS agent skills plugin](https://github.com/AntelopeJS/agent-skills) in
Claude Code. In Codex, run
`codex plugin marketplace add AntelopeJS/agent-skills` then
`codex plugin add antelopejs@antelopejs`. `AGENTS.md` holds the agent guidance
for this project. Add a module with `pnpm add` and a line in `config/dms.ts`, not
with `ajs project modules add`.

## Working on the template itself

Clone the repository instead of scaffolding it:

```bash
git clone https://github.com/AntelopeJS/template-dms-adonis.git
cd template-dms-adonis
pnpm install --frozen-lockfile
cp .env.example .env
node ace generate:key
```

`demo/` is a copy of the module of `template-dms-demo`, without the files that
only serve that repository (its screenshot capture scripts and the tests of its
own `package.json`). To bring a change over, check out `template-dms-demo` and
run:

```bash
pnpm demo:sync ../template-dms-demo
```

The script copies `src/`, `content/` and `frontend-vue/` into `demo/`, and
points the `dev` and `build` scripts of `demo/frontend-vue` at the project root,
where `frontend:dev` and `frontend:build` live. `git diff demo/` then shows what
the demo changed, and is empty when the two templates match.

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md). Before you open a pull request, run
`pnpm run checks` (the tests need MongoDB).

## License

[Apache-2.0](./LICENSE)
