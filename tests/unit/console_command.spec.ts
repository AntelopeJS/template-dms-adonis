import { spawn } from 'node:child_process'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'

const BOOT_TIMEOUT_MS = 60_000
const NO_MONGODB = 'mongodb://127.0.0.1:1/?serverSelectionTimeoutMS=500'

function runAce(...args: string[]) {
  const command = spawn(process.execPath, ['ace.js', ...args], {
    cwd: app.makePath(),
    env: {
      ...process.env,
      NODE_ENV: 'development',
      DMS_API_PORT: '0',
      MONGODB_URL: NO_MONGODB,
    },
  })
  return new Promise<{ code: number | null; output: string }>((resolve, reject) => {
    let output = ''
    const collect = (chunk: Buffer) => (output += chunk.toString())
    command.stdout.on('data', collect)
    command.stderr.on('data', collect)
    command.on('error', reject)
    command.on('close', (code) => resolve({ code, output }))
  })
}

test.group('Console commands', () => {
  test('list:routes answers without starting the DMS', async ({ assert }) => {
    const { code, output } = await runAce('list:routes')
    assert.include(output, '/dms/info')
    assert.equal(code, 0)
  }).timeout(BOOT_TIMEOUT_MS)
})
