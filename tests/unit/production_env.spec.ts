import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { parseEnv } from 'node:util'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'

const BOOT_TIMEOUT_MS = 30_000

/** The Stripe placeholders are left out: `@antelopejs/dms-saas` runs on them without a Stripe account. */
const isSigningSecret = (name: string) => name.endsWith('_SECRET') && !name.startsWith('STRIPE_')

const isPublished = ([name, value]: [string, string | undefined]) => isSigningSecret(name) && value

const exampleEnv = async () => parseEnv(await readFile(app.makePath('.env.example'), 'utf8'))

/** Starts a production server on the values of `.env.example` and returns its exit code and output. */
async function startProduction(variables: NodeJS.ProcessEnv = {}) {
  const server = spawn(process.execPath, ['--import', '@poppinss/ts-exec', 'bin/server.ts'], {
    cwd: app.makePath(),
    env: {
      ...process.env,
      ...(await exampleEnv()),
      NODE_ENV: 'production',
      APP_KEY: 'a'.repeat(32),
      ...variables,
    },
    timeout: BOOT_TIMEOUT_MS,
    killSignal: 'SIGKILL',
  })
  let output = ''
  server.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()))
  server.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()))
  await once(server, 'close')
  return { code: server.exitCode, output }
}

test.group('Production environment', () => {
  test('a production server refuses every secret .env.example publishes', async ({ assert }) => {
    const { code, output } = await startProduction()
    assert.equal(code, 1, output)
    const published = Object.entries(await exampleEnv())
      .filter(isPublished)
      .map(([name]) => name)
    assert.isNotEmpty(published)
    assert.deepEqual(
      published.filter((name) => !output.includes(`"${name}"`)),
      [],
      `secrets the refusal does not name:\n${output}`
    )
  }).timeout(BOOT_TIMEOUT_MS + 5000)

  test('a production server refuses plain-http cookies for a dashboard on https', async ({
    assert,
  }) => {
    const { code, output } = await startProduction({
      DMS_COOKIE_SECURE: 'false',
      DMS_CLIENT_BASE_URL: 'https://dashboard.example.com',
    })
    assert.equal(code, 1, output)
    assert.include(output, '"DMS_COOKIE_SECURE"')
  }).timeout(BOOT_TIMEOUT_MS + 5000)

  test('a production server accepts them for a dashboard on http', async ({ assert }) => {
    const { output } = await startProduction({
      DMS_COOKIE_SECURE: 'false',
      DMS_CLIENT_BASE_URL: 'http://localhost:3001',
    })
    assert.notInclude(output, '"DMS_COOKIE_SECURE"')
  }).timeout(BOOT_TIMEOUT_MS + 5000)

  test('a production server refuses to store uploads where pnpm build deletes them', async ({
    assert,
  }) => {
    for (const path of ['', '.antelope/file-storage']) {
      const { code, output } = await startProduction({ FILE_STORAGE_PATH: path })
      assert.equal(code, 1, output)
      assert.include(output, '"FILE_STORAGE_PATH"')
    }
    const { output } = await startProduction({ FILE_STORAGE_PATH: app.makePath('uploads') })
    assert.notInclude(output, '"FILE_STORAGE_PATH"')
  }).timeout(BOOT_TIMEOUT_MS * 3 + 5000)
})
