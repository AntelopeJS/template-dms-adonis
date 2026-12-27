import { test } from '@japa/runner'
import env from '#start/env'

const get = (path: string) => fetch(new URL(path, env.get('DMS_API_BASE_URL')))

test.group('DMS in AdonisJS', () => {
  test('answers beside the routes of the application, on the same port', async ({ assert }) => {
    const own = await get('/dms/info')
    assert.equal(own.status, 200)
    assert.include(await own.text(), '"servedBy":"adonis"')

    const menu = await get('/dms/sitelayout')
    assert.equal(menu.status, 200)
    assert.include(await menu.text(), '"siteLayoutTree"')
  })

  test('leaves an address nobody registered to AdonisJS', async ({ assert }) => {
    const missing = await get('/nope')
    assert.equal(missing.status, 404)
    assert.include(await missing.text(), 'Cannot GET:/nope')
  })
})
