import type { ApplicationService } from '@adonisjs/core/types'
import { createRuntime, type AntelopeRuntime } from '@antelopejs/core'
import env from '#start/env'
import { publicModuleOptions } from '#providers/public_module_options'

export const AntelopeRuntimeBinding = 'antelope.runtime'

declare module '@adonisjs/core/types' {
  interface ContainerBindings {
    [AntelopeRuntimeBinding]: AntelopeRuntime
  }
}

declare module '@antelopejs/core' {
  interface EmbeddedInterfaces {
    '@antelopejs/interface-dms': {
      GetFrontendModules(): Promise<{ name: string; options?: { homepage?: string } }[]>
    }
    '@antelopejs/interface-dms/client-base-url': {
      GetClientBaseUrl(): Promise<string | undefined>
    }
  }
}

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

export default class AntelopeProvider {
  private runtime?: AntelopeRuntime

  constructor(protected app: ApplicationService) {}

  register() {
    const publicOptions = publicModuleOptions((name) => env.get(name))
    this.runtime = createRuntime({
      projectFolder: this.app.makePath(),
      dev: this.app.inDev,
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
        'template-dms-demo': { path: this.app.makePath('demo') },
        '@antelopejs/api': {
          config: {
            publicBaseUrl: env.get('DMS_API_BASE_URL'),
            servers: [
              {
                protocol: 'http',
                host: env.get('DMS_API_HOST'),
                port: env.get('DMS_API_PORT'),
              },
            ],
            cors: {
              allowedOrigins: [env.get('DMS_CLIENT_BASE_URL')],
            },
          },
        },
        '@antelopejs/mongodb': {
          config: {
            url: env.get('MONGODB_URL'),
            database: env.get('MONGODB_DATABASE'),
            ...(!this.app.inProduction && { options: { serverSelectionTimeoutMS: 10_000 } }),
          },
        },
        '@antelopejs/event-store-database': {},
        '@antelopejs/auth-jwt': {
          config: { secret: env.get('DMS_JWT_SECRET') },
        },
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
      uses: ['@antelopejs/interface-dms'],
      logging: { channelFilter: { '*': 'warn' } },
    })

    this.app.container.bindValue(AntelopeRuntimeBinding, this.runtime)
  }

  /**
   * Starts the DMS with the server, the tests and the REPL. An Ace command, such as
   * `node ace list:routes`, runs without it: one that calls the DMS starts the runtime itself.
   */
  async start() {
    if (this.app.getEnvironment() === 'console') return
    if (this.app.inProduction && !env.get('SMTP_HOST')) {
      const logger = await this.app.container.make('logger')
      logger.warn(
        'SMTP_HOST is not set: every e-mail goes to a temporary test mailbox at Ethereal (ethereal.email), a third party, and none reaches its recipient. Set SMTP_HOST to your SMTP server.'
      )
    }
    try {
      await this.runtime?.start()
    } catch (error) {
      const mongoUnreachable =
        this.app.inTest &&
        error instanceof AggregateError &&
        error.errors.some(
          (cause) => cause instanceof Error && cause.name === 'MongoServerSelectionError'
        )
      if (mongoUnreachable) {
        throw new Error(
          'The tests need MongoDB at MONGODB_URL and none answered. Start it with `docker compose -f .github/compose.yml up -d --wait`.',
          { cause: error }
        )
      }
      throw error
    }
  }

  async shutdown() {
    await this.runtime?.stop()
  }
}
