import { defineConfig } from '@adonisjs/core/app'

export default defineConfig({
  /**
   * Ace commands registered from packages. The application's own commands are scanned from the
   * `./commands` directory.
   */
  commands: [() => import('@adonisjs/core/commands')],

  providers: [
    () => import('@adonisjs/core/providers/app_provider'),
    () => import('@adonisjs/core/providers/hash_provider'),
    {
      file: () => import('@adonisjs/core/providers/repl_provider'),
      environment: ['repl', 'test'],
    },
    () => import('#providers/app_provider'),
    () => import('@antelopejs/host-adonis/dms_provider'),
  ],

  preloads: [() => import('#start/routes'), () => import('#start/kernel')],

  /**
   * The workspace packages the application runs, copied into the production build with the
   * workspace file that lets `pnpm install --prod` find them: the host of the DMS modules, its AdonisJS package, then
   * the demo module with its compiled code, the Markdown it reads and the catalogs dms-lang edits.
   */
  metaFiles: [
    { pattern: 'pnpm-workspace.yaml', reloadServer: false },
    { pattern: 'host/package.json', reloadServer: false },
    { pattern: 'host/dist/**/*.js', reloadServer: false },
    { pattern: 'host-adonis/package.json', reloadServer: false },
    { pattern: 'host-adonis/dist/**/*.js', reloadServer: false },
    { pattern: 'demo/package.json', reloadServer: false },
    { pattern: 'demo/dist/**/*.js', reloadServer: false },
    { pattern: 'demo/content/**', reloadServer: false },
    { pattern: 'demo/frontend-vue/i18n/**', reloadServer: false },
  ],

  tests: {
    /** The test suites `node ace test` runs. Add or remove suites as the application needs. */
    suites: [
      {
        files: ['tests/unit/**/*.spec.{ts,js}'],
        name: 'unit',
        timeout: 2000,
      },
      {
        files: ['tests/functional/**/*.spec.{ts,js}'],
        name: 'functional',
        timeout: 30000,
      },
    ],
    forceExit: true,
  },
})
