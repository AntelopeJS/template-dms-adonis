/** The variables of `.env` the public options read. */
type PublicVariable = 'DMS_API_BASE_URL' | 'DMS_CLIENT_BASE_URL' | 'STRIPE_PUBLISHABLE_KEY'

/**
 * The public options of the modules whose dashboard frontend reads its config, shared by the
 * modules `config/dms.ts` runs and the dashboard `pnpm frontend:build` bundles from
 * `antelope.config.ts`, so both use the same homepage, URLs and keys. `config/dms.ts` adds the
 * secrets, which the dashboard never needs.
 */
export function publicModuleOptions(variable: (name: PublicVariable) => string | undefined) {
  return {
    '@antelopejs/dms': {
      homepage: '/home',
      apiBaseUrl: variable('DMS_API_BASE_URL'),
      clientBaseUrl: variable('DMS_CLIENT_BASE_URL'),
      meta: {
        title: 'AntelopeJS DMS on AdonisJS',
        description: 'DMS running in an AdonisJS application',
      },
    },
    '@antelopejs/dms-saas': {
      stripe: { publishableKey: variable('STRIPE_PUBLISHABLE_KEY') },
    },
    '@antelopejs/dms-marketing': {
      dashboardTracking: { enabled: true, snapshots: true },
      heatmapSampleRate: 1,
    },
  }
}
