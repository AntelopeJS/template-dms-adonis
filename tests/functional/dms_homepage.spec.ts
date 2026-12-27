import { test } from '@japa/runner'
import dmsConfig from '#config/dms'
import env from '#start/env'

test.group('DMS homepage', () => {
  test('is a page the DMS serves', async ({ assert }) => {
    const { homepage } = dmsConfig.modules['@antelopejs/dms'].config
    const url = new URL('/dms/page', env.get('DMS_API_BASE_URL'))
    url.searchParams.set('path', homepage)
    const response = await fetch(url)
    assert.equal(
      response.status,
      200,
      `${homepage}, where the dashboard sends visitors after sign-in and from /, is not a DMS page`
    )
  })
})
