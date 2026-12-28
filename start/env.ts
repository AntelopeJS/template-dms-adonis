import { isAbsolute } from 'node:path'
import { Env } from '@adonisjs/core/env'

/** Every development secret `.env.example` publishes contains it. */
const PUBLISHED_SECRET_MARK = 'change-me'

/** A signing secret. Production refuses the value `.env.example` publishes. */
function secret(name: string, value?: string) {
  const checked = Env.schema.string()(name, value)
  if (process.env.NODE_ENV === 'production' && checked.includes(PUBLISHED_SECRET_MARK)) {
    throw new Error(
      `Development value in environment variable "${name}". It is public: set a value of your own in production, such as the output of "openssl rand -hex 32"`
    )
  }
  return checked
}

/** `DMS_COOKIE_SECURE`. Production refuses `false` when browsers reach the dashboard over https. */
function cookieSecure(name: string, value?: string) {
  const isHttps = process.env.DMS_CLIENT_BASE_URL?.startsWith('https:')
  if (process.env.NODE_ENV === 'production' && value === 'false' && isHttps) {
    throw new Error(
      `"${name}" is false while DMS_CLIENT_BASE_URL is on https: remove it, so that browsers send the session cookies over https only`
    )
  }
  return value
}

/**
 * `FILE_STORAGE_PATH`. Production requires an absolute path: a relative one falls inside `build/`,
 * which `pnpm build` deletes with the uploaded files.
 */
function fileStoragePath(name: string, value?: string) {
  if (process.env.NODE_ENV === 'production' && !isAbsolute(value ?? '')) {
    throw new Error(
      `Set "${name}" to an absolute path outside build/: "pnpm build" deletes build/ and every file uploaded there`
    )
  }
  return value || '.antelope/file-storage'
}

/**
 * The validated environment. `Env.create` checks every variable below when the application
 * boots and casts each value to its JavaScript type.
 */
export default await Env.create(new URL('../', import.meta.url), {
  NODE_ENV: Env.schema.enum(['development', 'production', 'test'] as const),
  PORT: Env.schema.number(),
  APP_KEY: Env.schema.secret(),
  HOST: Env.schema.string({ format: 'host' }),
  LOG_LEVEL: Env.schema.string(),

  MONGODB_URL: Env.schema.string(),
  MONGODB_DATABASE: Env.schema.string(),

  DMS_API_HOST: Env.schema.string(),
  DMS_API_PORT: Env.schema.number(),
  /**
   * The origin browsers reach the DMS API at. `@antelopejs/api` requires it as `publicBaseUrl`
   * outside development; the provider passes `dev` to the runtime in development.
   */
  DMS_API_BASE_URL: Env.schema.string(),
  DMS_CLIENT_BASE_URL: Env.schema.string(),
  DMS_JWT_SECRET: secret,
  /** Signs the backend's calls to the dashboard's HTML renderer; the dashboard holds the same value. */
  DMS_HTML_RENDER_SECRET: secret,
  /**
   * The dashboard bootstrap credential. The DMS and the dashboard (`ajs dms build`) both read
   * this one from `.env`, in development and in production.
   */
  DMS_BOOTSTRAP_SECRET: secret,
  /** Encrypts the dashboard's session cookies. Only the dashboard reads it, from the same `.env`. */
  DMS_SESSION_SECRET: (name, value) => value && secret(name, value),
  /** Only the dashboard reads it, from the same `.env`: `false` lets its cookies travel over http. */
  DMS_COOKIE_SECURE: cookieSecure,
  /**
   * The setup token of the first administrator, at least 16 characters. When it is empty,
   * development prints the token the DMS generates and production shows `<DMS_SETUP_TOKEN>`
   * instead, so set it to create the administrator.
   */
  DMS_SETUP_TOKEN: Env.schema.string.optional(),

  /** The directory uploaded files are stored in. */
  FILE_STORAGE_PATH: fileStoragePath,

  /**
   * The SMTP server that sends the mail. Without `SMTP_HOST`, every mail goes to a temporary
   * Ethereal test mailbox instead of its recipient, and production warns about it at each start.
   * `SMTP_PORT` is 587 by default, and `SMTP_FROM` is the sender of a mail that names none.
   */
  SMTP_HOST: Env.schema.string.optional(),
  SMTP_PORT: Env.schema.number.optional(),
  SMTP_USER: Env.schema.string.optional(),
  SMTP_PASSWORD: Env.schema.string.optional(),
  SMTP_FROM: Env.schema.string.optional(),

  /** The Stripe account of `@antelopejs/dms-saas`. The demo runs on test placeholders. */
  STRIPE_SECRET_KEY: Env.schema.string(),
  STRIPE_PUBLISHABLE_KEY: Env.schema.string(),
  STRIPE_WEBHOOK_SECRET: Env.schema.string(),

  /** The demo's monitoring webhook */
  HELIO_MONITORING_WEBHOOK_SECRET: Env.schema.string.optional(),
})
