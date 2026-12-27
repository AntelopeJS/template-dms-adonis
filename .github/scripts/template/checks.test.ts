import assert from 'node:assert/strict'
import { test } from 'node:test'

import { copyProject, mustRun, pointTestEnv, run, withMongo } from './stack.ts'

await test('checks', async (t) => {
  const project = copyProject()
  t.after(() => project.remove())
  const cwd = project.dir
  await withMongo(async (mongo) => {
    await pointTestEnv(cwd, mongo)
    await mustRun('git', ['init', '-q'], { cwd })
    await mustRun('git', ['add', '-A'], { cwd })
    await mustRun(
      'git',
      [
        '-c',
        'user.name=test',
        '-c',
        'user.email=test@example.invalid',
        'commit',
        '-q',
        '-m',
        'initial',
      ],
      { cwd }
    )
    const checks = await run('pnpm', ['run', 'checks'], { cwd, timeoutMs: 600_000 })
    assert.equal(checks.code, 0, checks.output.slice(-6000))
  })
})
