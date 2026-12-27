import app from '@adonisjs/core/services/app'
import router from '@adonisjs/core/services/router'
import type { HttpContext, HttpRequest } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import { DmsBinding } from '#providers/dms_provider'

/** Whether the application has a route of its own for this request. It wins over the DMS. */
function isOwnRoute(request: HttpRequest) {
  const hostname = router.usingDomains ? request.hostname() : undefined
  const { shouldDecodeParam } = request.parsedUrl
  return router.match(request.url(), request.method(), shouldDecodeParam, hostname) !== null
}

/**
 * Hands the DMS the requests it answers. Its modules add and remove addresses while they run, so
 * each request asks. It is a server middleware because a DMS route reads its own body, before the
 * body parser of the router would.
 */
export default class DmsMiddleware {
  async handle({ request, response }: HttpContext, next: NextFn) {
    const dms = await app.container.make(DmsBinding)
    if (!dms.serves(request.request) || isOwnRoute(request)) {
      await next()
      return
    }
    for (const [name, value] of Object.entries(response.getHeaders()))
      if (value !== undefined) response.response.setHeader(name, value)
    await dms.serve(request.request, response.response)
  }
}
