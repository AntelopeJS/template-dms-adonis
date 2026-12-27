import type { HttpContext } from '@adonisjs/core/http'
import type { ApplicationService } from '@adonisjs/core/types'
import * as fleet from 'dms-protocol-trial'
import { type AttachedDms, attachDms } from 'dms-protocol-trial/slice'
import env from '#start/env'

const answer = async (dms: AttachedDms, { request, response }: HttpContext) => {
  const body = request.raw()
  const result = await dms.handle({
    request: request.request,
    response: response.response,
    ...(body !== null && { rawBody: Buffer.from(body) }),
  })
  for (const [name, value] of Object.entries(result.getHeaders())) response.header(name, value)
  response.status(result.getStatus()).type(result.getContentType())
  return result.isStream()
    ? response.stream(result.getWriteStream())
    : response.send(result.getBody())
}

/**
 * The DMS as a library of this application: its routes are AdonisJS routes, on AdonisJS's own port,
 * and no AntelopeJS runtime starts. `antelope_provider.ts` is the other way to host the same pages.
 */
export default class DmsProtocolProvider {
  private dms?: AttachedDms

  constructor(protected app: ApplicationService) {}

  async start() {
    const dms = await attachDms(
      {
        jwtSecret: env.get('DMS_JWT_SECRET'),
        mongodbUrl: env.get('MONGODB_URL'),
        database: env.get('MONGODB_DATABASE'),
        apiBaseUrl: env.get('DMS_API_BASE_URL'),
        clientBaseUrl: env.get('DMS_CLIENT_BASE_URL'),
      },
      [fleet]
    )
    this.dms = dms
    const router = await this.app.container.make('router')
    for (const address of dms.addresses) router.any(address, (context) => answer(dms, context))
  }

  async shutdown() {
    await this.dms?.close()
  }
}
