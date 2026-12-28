# AntelopeJS DMS inside AdonisJS

This AdonisJS application runs the AntelopeJS DMS as a library, without the AntelopeJS runtime:
`antelope.config.ts` is read only by `ajs dms build` and `ajs dms start`, and lists
the installed dependencies that ship a dashboard frontend, plus the demo module in `demo/`.
It gives each module whose frontend reads its config the public options of
`providers/public_module_options.ts`, as `config/dms.ts` does, so the dashboard and the runtime
agree on the homepage, URLs and keys. `config/dms.ts` lists the
modules and their configuration: the DMS modules are ordinary npm dependencies, and
`template-dms-demo` is the local module in `demo/`. `@antelopejs/host-adonis`, in
`host-adonis/`, starts them and hands them their requests, through `@antelopejs/host` in `host/`,
whose contract is `host/HOST.md`. `host/PROTOCOL.md` describes the pages an application writes in
its own framework. Application code imports the `@antelopejs/interface-*` packages and calls
them; add each one to `package.json` in the range the DMS modules use.

`demo/` holds the pages, seed data and frontend of the demo, Helio: `demo/src` is an
AntelopeJS module (its pages, tables, fixtures and controllers), `demo/content` the Markdown
its home page reads, `demo/frontend-vue` its frontend module and translations. It is a
workspace package with its own TypeScript, oxlint, oxfmt and knip configs, in the demo's
style (double quotes, semicolons), built to `demo/dist` by `pnpm install`, `pnpm dev` and `pnpm build`.
The root scripts run its checks after the application's.

The DMS guidance ships as skills inside its packages. `pnpm install` runs
`agent-skills sync` (the `postinstall` script), which links them into
`.claude/skills/` for Claude Code and `.agents/skills/` for Codex. In a project
created before this, run `/antelopejs:sync-skills` in Claude Code, or
`pnpm exec agent-skills sync` in either agent; `/antelopejs:skills` lists what is
synced. Restart Codex if a skill does not appear.

- Start with the `dms` skill for the mental model and its routing, and follow
  `dms-best-practices` when building pages and blocks.

The DMS skills assume an
`ajs`-driven project when they talk about `antelope.config.ts` and dev servers:
here, configure modules in `config/dms.ts` and run the app with `pnpm dev`. The
dashboard is built and served with `pnpm frontend:build` then
`pnpm frontend:start` while `pnpm dev` runs; `ajs dms dev` does not work
here.

## Checks

`pnpm run checks` runs typecheck, lint, format, knip, `pnpm test`, size,
suppressions and sync, and prints only what failed.

- `pnpm test` boots the whole application, so it needs MongoDB on
  `mongodb://localhost:27017`. It reads `.env.test` (`NODE_ENV=test`) and
  falls back to `.env` for keys `.env.test` lacks. CI has no `.env` while it
  runs the tests, so add every new key of `start/env.ts` to `.env.example` and
  `.env.test`.
- `checks` does not build or start the app. CI runs `pnpm build`, and the
  template's journeys in `.github/scripts/template` scaffold a project, start
  `node ace serve` and query `/dms/info` and the DMS API: see
  `.github/workflows/ci.yml`.
- `guardrails.suppressions.json` caps the lint directives, `@ts-expect-error`,
  `@ts-ignore` and `SAFETY:` comments; its numbers only go down. After you
  remove suppressions, run `pnpm run suppressions:update` and commit the
  lowered file. `pnpm run checks` fails when a count rises above its ceiling.
- The code style is AdonisJS's (no semicolons, single quotes, 100 columns), set
  in `oxfmt.config.ts`. `oxlint.config.ts` carries the `@adonisjs/eslint-config`
  rules oxlint has. `node ace make:*` output still needs `pnpm format`; delete
  the commented `HttpContext` import of a generated controller and give a
  generated test an assertion before you commit.

<!-- antelopejs-guardrails:start -->
<!-- Managed by @antelopejs/tooling-configs. `antelopejs-sync` rewrites everything between these markers; write repository-specific guidance outside them. -->

## Guardrails

Lint with `oxlint` and format with `oxfmt`; both read the configs at the repository root. Fix every finding: no rule warns.

### Comments

Say it in code: a constraint in a type, a lint rule or a test, a public item's contract in TSDoc. Other comments are lint directives naming their rules, `@ts-expect-error <reason>`, `SAFETY: <reason>` above a type assertion, and license or tool directives. A reason states what the code does now.

### Tests

Each test names the wrong implementation it fails on, or is deleted. Drive behaviour through the public interface. An invariant over many files is a lint rule.

### Review

No tool checks these:

- A type guard checks the nested elements and values it claims.
- A no-upward import rule rejects same-tier peers; probe it with an import.
- A finding only an evasion or a patched internal can trigger goes under Attention and never blocks.

<!-- antelopejs-guardrails:end -->
