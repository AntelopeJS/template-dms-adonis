import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { copyProject, run } from './stack.ts'

await test('lint-typecheck', async (t) => {
  const project = copyProject()
  t.after(() => project.remove())
  for (const script of ['typecheck', 'lint', 'format:check', 'knip']) {
    const result = await run('pnpm', ['run', script], { cwd: project.dir })
    assert.equal(result.code, 0, `pnpm run ${script}:\n${result.output.slice(-4000)}`)
  }
})

await test('lint-rejects', async (t) => {
  const project = copyProject()
  t.after(() => project.remove())
  const broken = join(project.dir, 'start/broken.ts')
  writeFileSync(broken, "export const broken: number = 'text'\n")
  const typecheck = await run('pnpm', ['run', 'typecheck'], { cwd: project.dir })
  assert.notEqual(typecheck.code, 0, 'typecheck failed')
  assert.match(typecheck.output, /not assignable to type 'number'/)
  writeFileSync(broken, 'debugger\nexport {}\n')
  const lint = await run('pnpm', ['run', 'lint'], { cwd: project.dir })
  assert.notEqual(lint.code, 0, 'lint failed')
  assert.match(lint.output, /debugger/)
})
