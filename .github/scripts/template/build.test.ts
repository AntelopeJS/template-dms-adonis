import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { test } from 'node:test'

import {
  commandEnv,
  copyProject,
  freePort,
  getJson,
  isRecord,
  killGroup,
  mustRun,
  run,
  setEnvValues,
  sleep,
  withMongo,
  withServer,
  writeEnv,
} from './stack.ts'

await test('production-server', async (t) => {
  const project = copyProject()
  t.after(() => project.remove())
  await withMongo(async (mongo) => {
    const ports = await writeEnv(project.dir, mongo)
    await mustRun('pnpm', ['build'], { cwd: project.dir })
    const build = join(project.dir, 'build')
    await mustRun('pnpm', ['install', '--prod', '--ignore-workspace', '--ignore-scripts'], {
      cwd: build,
    })
    await mustRun('cp', ['../.env', '.env'], { cwd: build })
    const refused = await run('node', ['bin/server.js'], { cwd: build, timeoutMs: 60_000 })
    assert.equal(refused.code, 1, `the example secrets are refused:\n${refused.output}`)
    assert.match(refused.output, /"DMS_JWT_SECRET"/, 'the refusal names the secret')

    const own = () => randomBytes(32).toString('hex')
    setEnvValues(join(build, '.env'), {
      DMS_JWT_SECRET: own(),
      DMS_HTML_RENDER_SECRET: own(),
      DMS_BOOTSTRAP_SECRET: own(),
      DMS_SESSION_SECRET: own(),
      FILE_STORAGE_PATH: join(project.dir, 'uploads'),
    })
    await withServer(
      build,
      ports,
      async (server) => {
        const home = await getJson(`${server.url}/`)
        assert.ok(isRecord(home.json) && isRecord(home.json.dms), 'the home route reports the DMS')
        assert.equal(home.json.dms.running, true, 'the built server runs the DMS')
        const reload = await fetch(`http://localhost:${ports.api}/dms/dev/reload`)
        await reload.body?.cancel()
        assert.equal(reload.status, 404, 'the built server has no development route')
      },
      ['node', 'bin/server.js']
    )
  })
})

await test('dashboard', async (t) => {
  const project = copyProject()
  t.after(() => project.remove())
  const token = 'template-test-dashboard-setup-token'
  await withMongo(async (mongo) => {
    const ports = await writeEnv(project.dir, mongo, { DMS_SETUP_TOKEN: token })
    await withServer(project.dir, ports, async () => {
      await mustRun('pnpm', ['frontend:build'], { cwd: project.dir, timeoutMs: 900_000 })
      const port = await freePort()
      const dashboard = spawn('pnpm', ['frontend:start', '-p', String(port)], {
        cwd: project.dir,
        env: commandEnv(),
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let log = ''
      dashboard.stdout.on('data', (chunk: Buffer) => (log += chunk.toString()))
      dashboard.stderr.on('data', (chunk: Buffer) => (log += chunk.toString()))
      try {
        const wizard = `http://localhost:${port}/onboarding?token=${token}`
        let status = 0
        let body = ''
        for (let attempt = 0; attempt < 60 && status !== 200; attempt += 1) {
          const response = await fetch(wizard).catch(() => null)
          status = response?.status ?? 0
          body = (await response?.text()) ?? ''
          if (status !== 200) await sleep(1000)
        }
        assert.equal(status, 200, `the wizard answers:\n${log.slice(-4000)}`)
        assert.match(body, /<title>Set up your platform/, "the wizard's title is translated")
        assert.match(body, /Welcome to AntelopeJS DMS/, 'the wizard renders its first step')
        assert.match(body, /"homepage":"\/home"/, "the dashboard carries the provider's homepage")
        assert.match(
          body,
          new RegExp(`"baseURL":"http://localhost:${ports.api}"`),
          'the dashboard calls the DMS API at DMS_API_BASE_URL of .env'
        )
        assert.match(
          log,
          /DMS_OAUTH_RELAY_SECRET from the environment/,
          'the dashboard gets the relay secret antelope.config.ts computes'
        )
      } finally {
        killGroup(dashboard)
      }
    })
  })
})
