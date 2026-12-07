import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { scaffolded } from './stack.ts'

await test('skills-sync-on-install', () => {
  for (const folder of ['.claude/skills', '.agents/skills']) {
    assert.ok(
      existsSync(join(scaffolded(), folder, 'dms--dms')),
      `pnpm install linked the dms skill into ${folder}`
    )
  }
})
