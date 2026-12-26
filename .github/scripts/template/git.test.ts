import assert from 'node:assert/strict'
import { cpSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

import { copyProject, mustRun, run, scaffolded } from './stack.ts'

await test('gitignore', async (t) => {
  const project = copyProject()
  t.after(() => project.remove())
  const cwd = project.dir
  await mustRun('pnpm', ['build'], { cwd })
  writeFileSync(join(cwd, '.env'), 'APP_KEY=test\n')
  await mustRun('git', ['init', '-q'], { cwd })
  for (const path of ['.env', '.env.local', 'node_modules/x', 'build/x', '.antelope/x', 'tmp/x']) {
    const ignored = await run('git', ['check-ignore', '-q', path], { cwd })
    assert.equal(ignored.code, 0, `${path} is ignored`)
  }
  for (const path of [
    'providers/antelope_provider.ts',
    '.env.example',
    '.env.test',
    'package.json',
  ]) {
    const kept = await run('git', ['check-ignore', '-q', path], { cwd })
    assert.equal(kept.code, 1, `${path} is not ignored`)
  }
  const others = await mustRun('git', ['ls-files', '--others', '--exclude-standard'], { cwd })
  assert.deepEqual(
    others.stdout
      .split('\n')
      .filter((path) => /^(node_modules|build|tmp|\.antelope)\/|^\.env$/.test(path)),
    [],
    'no secret, dependency or build file is left untracked'
  )
})

await test('dockerignore', async (t) => {
  const project = copyProject()
  const image = `template-dms-adonis-image-${process.pid}`
  t.after(async () => {
    await run('docker', ['rmi', '-f', image], { cwd: scaffolded() })
    project.remove()
  })
  const cwd = project.dir
  const local = ['.env', '.env.production.local', 'build/.env', '.antelope/dms-dev.json']
  for (const path of local) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true })
    writeFileSync(join(cwd, path), 'made-up\n')
  }
  cpSync(join(cwd, 'package.json'), join(cwd, 'build/package.json'))
  const dockerfile = join(cwd, 'Dockerfile')
  writeFileSync(dockerfile, 'FROM mongo:7\nWORKDIR /app\nCOPY . .\n')
  await mustRun('docker', ['build', '-q', '-t', image, '.'], { cwd })
  const listed = await mustRun(
    'docker',
    ['run', '--rm', '--entrypoint', 'find', image, '.', '-type', 'f'],
    { cwd }
  )
  const files = listed.stdout.split('\n').map((path) => path.replace('./', ''))
  assert.deepEqual(
    local.filter((path) => files.includes(path)),
    [],
    'the image holds no local file'
  )
  for (const path of ['.env.example', 'package.json', 'build/package.json', 'demo/src/index.ts']) {
    assert.ok(files.includes(path), `the image holds ${path}`)
  }
})
