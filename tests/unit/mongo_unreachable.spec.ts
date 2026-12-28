import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { performance } from 'node:perf_hooks'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'

const DRIVER_DEFAULT_SELECTION_MS = 30_000
const SELECTION_ERROR = 'MongoServerSelectionError'

/**
 * The nightly tier runs this suite beside four busy loops per CPU, which stretches the CPU-bound
 * boot of the server to 3 to 7 times its idle 4.4 s. Every other tier keeps the tight budget.
 */
const STRESS_BUDGET_FACTOR = 2
const BUDGET_MS =
  DRIVER_DEFAULT_SELECTION_MS *
  (process.env.ANTELOPEJS_CI_TIER === 'nightly' ? STRESS_BUDGET_FACTOR : 0.8)

test.group('MongoDB unreachable', () => {
  test('a development server gives up well before the driver default', async ({ assert }) => {
    const startedAt = performance.now()
    const server = spawn(process.execPath, ['--import', '@poppinss/ts-exec', 'bin/server.ts'], {
      cwd: app.makePath(),
      env: {
        ...process.env,
        NODE_ENV: 'development',
        MONGODB_URL: 'mongodb://127.0.0.1:1',
        PORT: '0',
        DMS_API_PORT: '0',
      },
    })
    try {
      let output = ''
      const collect = (chunk: Buffer) => (output += chunk.toString())
      server.stdout.on('data', collect)
      server.stderr.on('data', collect)
      await once(server, 'close')

      assert.isBelow(performance.now() - startedAt, BUDGET_MS)
      assert.equal(server.exitCode, 1, output)
      assert.include(output, SELECTION_ERROR)
      assert.notInclude(output, 'started HTTP server')
    } finally {
      server.kill()
    }
  }).timeout(BUDGET_MS + DRIVER_DEFAULT_SELECTION_MS)
})
