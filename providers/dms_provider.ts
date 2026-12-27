import { format } from 'node:util'
import type { ApplicationService } from '@adonisjs/core/types'
import type { ServerConfig } from '@adonisjs/core/types/http'
import { type HostedModules, type HostOptions, startModules } from 'module-host'

export const DmsBinding = 'dms'

/** The handler of every route the DMS answers. `dms_middleware.ts` answers them first, so it never runs. */
export function dmsRoute() {}

declare module '@adonisjs/core/types' {
  interface ContainerBindings {
    [DmsBinding]: HostedModules
  }
}

/** `config/dms.ts`: the modules to run and the origins browsers may call from. */
export type DmsConfig = Pick<HostOptions, 'modules' | 'cors'>

/** The name AdonisJS's logger gives a level of `interface-core`. An entry without a level is information. */
function levelName(levelId: number) {
  if (levelId >= 40) return 'error'
  if (levelId >= 30) return 'warn'
  if (levelId >= 20 || levelId < 0) return 'info'
  return levelId >= 10 ? 'debug' : 'trace'
}

/**
 * Runs the DMS as a library of this application. AdonisJS owns the process, the port and the
 * router: each address of the DMS is one of its routes, beside the application's own.
 */
export default class DmsProvider {
  private dms?: HostedModules

  constructor(protected app: ApplicationService) {}

  async start() {
    const { modules, cors } = this.app.config.get<DmsConfig>('dms')
    const logger = await this.app.container.make('logger')
    const dms = await startModules({
      modules,
      cors,
      log: ({ levelId, channel, args }) => logger[levelName(levelId)]({ channel }, format(...args)),
      runtime: {
        dev: this.app.inDev,
        env: this.app.nodeEnvironment,
        projectPath: this.app.makePath(),
      },
    })
    this.dms = dms
    this.app.container.bindValue(DmsBinding, dms)

    const router = await this.app.container.make('router')
    router.use([() => import('#middleware/dms_middleware')])
    for (const address of dms.addresses()) router.any(address, dmsRoute)
    this.answerBadUrls(dms)
  }

  /** AdonisJS refuses a malformed escape such as `%E9` before it looks for a route. The DMS reads it as sent. */
  private answerBadUrls(dms: HostedModules) {
    const http = this.app.config.get<ServerConfig>('app.http')
    const { onBadUrl } = http
    http.onBadUrl = (request, response) =>
      dms.serves(request) ? void dms.serve(request, response) : onBadUrl(request, response)
  }

  /** Runs before AdonisJS closes its server, which waits for every connection: the realtime streams end only when the DMS stops. */
  async ready() {
    this.app.terminating(() => this.dms?.stop())
  }
}
