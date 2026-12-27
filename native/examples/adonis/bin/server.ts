await import("reflect-metadata");
const { Ignitor, prettyPrintError } = await import("@adonisjs/core/ignitor");

const APP_ROOT = new URL("../../../../", import.meta.url);

new Ignitor(APP_ROOT, {
  importer: (filePath) =>
    import(
      filePath.startsWith(".") ? new URL(filePath, APP_ROOT).href : filePath
    ),
})
  .tap((app) => {
    app.rcContents({
      providers: [
        () => import("@adonisjs/core/providers/app_provider"),
        () => import("@adonisjs/core/providers/hash_provider"),
        () => import("../providers/config_provider.js"),
        () => import("@adonisjs/lucid/database_provider"),
        () => import("../../../../providers/dms_provider.js"),
      ],
      preloads: [
        () => import("../../../../start/kernel.js"),
        () => import("../start/routes.js"),
      ],
    });
    app.listen("SIGTERM", () => app.terminate());
  })
  .httpServer()
  .start()
  .catch(async (error: unknown) => {
    await prettyPrintError(error);
    process.exit(1);
  });
