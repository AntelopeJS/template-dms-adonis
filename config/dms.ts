import app from '@adonisjs/core/services/app'
import env from '#start/env'
import type { DmsConfig } from '@antelopejs/host-adonis'
import { publicModuleOptions } from '#providers/public_module_options'

/** The SMTP server of the environment, or a temporary Ethereal test mailbox when it names none. */
function mailTransport() {
  const host = env.get('SMTP_HOST')
  if (!host) return { ethereal: true }
  const user = env.get('SMTP_USER')
  return {
    host,
    port: env.get('SMTP_PORT', 587),
    auth: user && { user, pass: env.get('SMTP_PASSWORD') },
    defaults: { from: env.get('SMTP_FROM') },
  }
}

const publicOptions = publicModuleOptions((name) => env.get(name))

/** The DMS modules this application runs, each with its configuration. */
const dmsConfig = {
  modules: {
    '@antelopejs/dms': {
      config: {
        ...publicOptions['@antelopejs/dms'],
        auth: { jwtSecret: env.get('DMS_JWT_SECRET') },
        htmlRender: { serviceSecret: env.get('DMS_HTML_RENDER_SECRET') },
        frontend: { bootstrapSecret: env.get('DMS_BOOTSTRAP_SECRET') },
      },
    },
    '@antelopejs/dms-api': {},
    '@antelopejs/dms-database': {},
    '@antelopejs/dms-automation': {},
    '@antelopejs/dms-saas': {
      config: {
        stripe: {
          ...publicOptions['@antelopejs/dms-saas'].stripe,
          secretKey: env.get('STRIPE_SECRET_KEY'),
          webhookSecret: env.get('STRIPE_WEBHOOK_SECRET'),
        },
      },
    },
    '@antelopejs/dms-lang': { config: { editable: true } },
    '@antelopejs/dms-media': {},
    '@antelopejs/dms-marketing': { config: publicOptions['@antelopejs/dms-marketing'] },
    '@antelopejs/dms-mailing': {},
    'template-dms-demo': { path: 'demo' },
    '@antelopejs/mongodb': {
      config: {
        url: env.get('MONGODB_URL'),
        database: env.get('MONGODB_DATABASE'),
        ...(!app.inProduction && { options: { serverSelectionTimeoutMS: 10_000 } }),
      },
    },
    '@antelopejs/event-store-database': {},
    '@antelopejs/auth-jwt': { config: { secret: env.get('DMS_JWT_SECRET') } },
    '@antelopejs/file-storage-local': {
      config: {
        storagePath: env.get('FILE_STORAGE_PATH'),
        baseUrl: env.get('DMS_API_BASE_URL'),
        defaultVisibility: 'private',
        stagingExpiration: 24 * 60 * 60,
      },
    },
    '@antelopejs/nodemailer': { config: mailTransport() },
  },
  cors: { allowedOrigins: [env.get('DMS_CLIENT_BASE_URL')] },
} satisfies DmsConfig

export default dmsConfig
