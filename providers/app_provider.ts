import type { ApplicationService } from '@adonisjs/core/types'
import env from '#start/env'

export default class AppProvider {
  constructor(protected app: ApplicationService) {}

  /** Says, before the DMS sets up its mail transport, that `config/dms.ts` gives it none of your own. */
  async boot() {
    if (!this.app.inProduction || env.get('SMTP_HOST')) return
    const logger = await this.app.container.make('logger')
    logger.warn(
      'SMTP_HOST is not set: every e-mail goes to a temporary test mailbox at Ethereal (ethereal.email), a third party, and none reaches its recipient. Set SMTP_HOST to your SMTP server.'
    )
  }
}
