await import('reflect-metadata')
const { Ignitor, prettyPrintError } = await import('@adonisjs/core/ignitor')
const { conformanceModules } = await import('../conformance/dist/modules.js')

const APP_ROOT = new URL('../', import.meta.url)

new Ignitor(APP_ROOT, {
  importer: (filePath) =>
    import(filePath.startsWith('.') ? new URL(filePath, APP_ROOT).href : filePath),
})
  .tap((app) => {
    app.rcContents({
      providers: [
        () => import('@adonisjs/core/providers/app_provider'),
        () => import('@adonisjs/core/providers/hash_provider'),
        () => import('@antelopejs/host-adonis/dms_provider'),
      ],
      preloads: [() => import('#start/kernel')],
    })
    void app.booted(() => {
      app.config.set('dms', {
        modules: conformanceModules(),
        cors: { allowedOrigins: [process.env.DMS_CLIENT_BASE_URL] },
      })
    })
    app.listen('SIGTERM', () => app.terminate())
  })
  .httpServer()
  .start()
  .catch(async (error: unknown) => {
    process.exitCode = 1
    await prettyPrintError(error)
  })
