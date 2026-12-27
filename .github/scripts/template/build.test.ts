import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { test } from 'node:test'

import {
  copyProject,
  getJson,
  isRecord,
  mustRun,
  run,
  setEnvValues,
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
