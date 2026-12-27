import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'

const BOOT_TIMEOUT_MS = 60_000
const NO_MONGODB = 'mongodb://127.0.0.1:1/?serverSelectionTimeoutMS=500'
const NO_ETHEREAL_API = 'http://127.0.0.1:1'
const TEST_MAILBOX_REQUEST = /\[Email\] Ethereal test account/

const ownSecret = () => randomBytes(32).toString('hex')

/**
 * What a production server prints until it exits. It sets its modules up, the mail transport
 * included, then stops because no MongoDB answers.
 */
function productionLog(variables: NodeJS.ProcessEnv) {
  const server = spawn(process.execPath, ['--import', '@poppinss/ts-exec', 'bin/server.ts'], {
    cwd: app.makePath(),
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: '0',
      DMS_API_PORT: '0',
      DMS_JWT_SECRET: ownSecret(),
      DMS_HTML_RENDER_SECRET: ownSecret(),
      DMS_BOOTSTRAP_SECRET: ownSecret(),
      FILE_STORAGE_PATH: app.makePath('.antelope/file-storage'),
      MONGODB_URL: NO_MONGODB,
      ETHEREAL_API: NO_ETHEREAL_API,
      ...variables,
    },
  })
  return new Promise<string>((resolve, reject) => {
    let output = ''
    const collect = (chunk: Buffer) => (output += chunk.toString())
    server.stdout.on('data', collect)
    server.stderr.on('data', collect)
    server.on('error', reject)
    server.on('close', () => resolve(output))
  })
}

test.group('Production mail', () => {
  test('a server without SMTP_HOST says that its mail goes to a test mailbox', async ({
    assert,
  }) => {
    const output = await productionLog({ SMTP_HOST: '' })
    assert.match(output, TEST_MAILBOX_REQUEST)
    assert.match(output, /SMTP_HOST is not set/)
  }).timeout(BOOT_TIMEOUT_MS)

  test('a server with SMTP_HOST asks for no test mailbox', async ({ assert }) => {
    const output = await productionLog({ SMTP_HOST: '127.0.0.1' })
    assert.match(output, /MongoServerSelectionError/)
    assert.notMatch(output, /ethereal/i)
  }).timeout(BOOT_TIMEOUT_MS)
})
