import app from '@adonisjs/core/services/app'
import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import { DmsBinding, dmsRoute } from '#providers/dms_provider'

/**
 * Hands the DMS its requests before the body parser reads them: a DMS route reads its own body,
 * an uploaded text or JSON file among them. `dms_provider.ts` registers it before the middleware
 * of `start/kernel.ts`.
 */
export default class DmsMiddleware {
  async handle({ route, request, response }: HttpContext, next: NextFn) {
    if (route?.handler !== dmsRoute) {
      await next()
      return
    }
    const dms = await app.container.make(DmsBinding)
    for (const [name, value] of Object.entries(response.getHeaders()))
      if (value !== undefined) response.response.setHeader(name, value)
    await dms.serve(request.request, response.response)
  }
}
