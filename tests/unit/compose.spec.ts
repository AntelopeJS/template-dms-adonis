import { spawnSync } from 'node:child_process'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'

const compose = (...args: string[]) =>
  spawnSync('docker', ['compose', ...args], { cwd: app.makePath(), encoding: 'utf8' })

test.group('Development MongoDB', () => {
  test('is published on the local machine only, not on every network interface', ({ assert }) => {
    const config = compose('-f', '.github/compose.yml', 'config')
    assert.equal(config.status, 0, config.stderr)
    assert.match(config.stdout, /host_ip: 127\.0\.0\.1\n\s+target: 27017\n/)
  }).skip(compose('version').status !== 0, 'needs Docker Compose')
})
