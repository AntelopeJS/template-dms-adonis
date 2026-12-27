import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { cpSync, existsSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import {
  copyProject,
  DEFAULT_DATABASE,
  DEMO_FRONTEND_MODULE,
  getJson,
  installAsUser,
  isRecord,
  isString,
  mongosh,
  mustRun,
  root,
  sleep,
  withMongo,
  withServer,
  writeEnv,
} from './stack.ts'

await test('demo-content', async (t) => {
  const project = copyProject()
  t.after(() => project.remove())
  await withMongo(async (mongo) => {
    const ports = await writeEnv(project.dir, mongo)
    await withServer(project.dir, ports, async (server) => {
      const info = await getJson(`${server.url}/dms/info`)
      assert.ok(
        JSON.stringify(info.json).includes(DEMO_FRONTEND_MODULE),
        'the demo frontend module is listed'
      )
      const home = await fetch(`http://localhost:${ports.api}/dms/page?path=/home`)
      assert.equal(home.status, 200, 'the demo home page is a DMS page')
      const customers = await mongosh(
        mongo,
        `db.getSiblingDB('${DEFAULT_DATABASE}')['dms-tenant__helio_customers'].countDocuments({ _instance: 'default' })`
      )
      assert.ok(Number(customers) > 0, "the first workspace holds Helio's customers")
    })
  })
})

/** The tables a member of a new workspace opens, by their route under `/api/helio`. */
const WORKSPACE_TABLES = ['customers', 'quotes', 'projects', 'invoices', 'products']

const PLANS_TIMEOUT_MS = 30_000

/**
 * Creates a workspace at the public sign-up and logs its owner in. The first start on an empty
 * database answers `/dms/info` before it has written the plans: the sign-up answers 409 until then.
 */
async function signUp(api: string): Promise<{ tenant: string; token: string }> {
  const post = async (
    path: string,
    body: Record<string, string | boolean | Record<string, never>>
  ) => {
    const send = () =>
      fetch(`${api}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    const deadline = Date.now() + PLANS_TIMEOUT_MS
    let response = await send()
    while (response.status === 409 && Date.now() < deadline) {
      await sleep(250)
      response = await send()
    }
    const text = await response.text()
    assert.ok(response.ok, `${path} answers ${response.status}: ${text}`)
    const answer: unknown = JSON.parse(text)
    assert.ok(isRecord(answer))
    return answer
  }
  const email = 'second@example.com'
  const password = `Second ${randomUUID()}`
  const { tenantId } = await post('/api/saas/register', {
    email,
    name: 'Second',
    password,
    workspaceName: 'Second workspace',
    hasAcceptedLegal: true,
    extras: {},
  })
  const { access_token: token } = await post('/api/auth/login', { email, password })
  assert.ok(isString(tenantId) && isString(token))
  return { tenant: tenantId, token }
}

await test('demo-workspaces', async (t) => {
  const project = copyProject()
  t.after(() => project.remove())
  await withMongo(async (mongo) => {
    const ports = await writeEnv(project.dir, mongo)
    await withServer(project.dir, ports, async () => {
      const api = `http://localhost:${ports.api}`
      const second = await signUp(api)
      const read = async (path: string) => {
        const response = await fetch(`${api}/api/helio/${path}`, {
          headers: { authorization: `Bearer ${second.token}` },
        })
        return { status: response.status, body: await response.text() }
      }
      const inDatabase = (table: string, query: string) =>
        mongosh(
          mongo,
          `JSON.stringify(db.getSiblingDB('${DEFAULT_DATABASE}')['dms-tenant__helio_${table}'].${query})`
        )
      const firstIds = new Map<string, string>()
      for (const table of WORKSPACE_TABLES) {
        const listed = await read(`${table}/list?limit=100`)
        assert.equal(listed.status, 200, `the second workspace lists its ${table}: ${listed.body}`)
        const rows: unknown = JSON.parse(listed.body)
        assert.ok(isRecord(rows) && Array.isArray(rows.results))
        const ids = rows.results.map((row: unknown) => (isRecord(row) ? String(row._id) : ''))
        firstIds.set(table, ids[0] ?? '')
        const owners = await inDatabase(
          table,
          `distinct('_instance', { _id: { $in: ${JSON.stringify(ids)} } })`
        )
        assert.equal(
          owners,
          JSON.stringify([second.tenant]),
          `every one of the ${table} it lists is its own`
        )
      }
      const own = encodeURIComponent(firstIds.get('projects') ?? '')
      const page = await read(`project-detail/${own}`)
      assert.equal(page.status, 200, `it opens its own project: ${page.body}`)
      const foreign: unknown = JSON.parse(
        await inDatabase('customers', "findOne({ _instance: 'default' })._id")
      )
      assert.ok(isString(foreign), 'the first workspace holds customers')
      const refused = await read(`customers/get?id=${encodeURIComponent(foreign)}`)
      assert.equal(refused.status, 404, "it cannot open the first workspace's customer")
    })
  })
})

await test('demo-sync', async (t) => {
  const project = copyProject()
  t.after(() => project.remove())
  const cwd = project.dir
  await installAsUser(cwd)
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
      'scaffold',
    ],
    { cwd }
  )
  const source = mkdtempSync(join(root(), 'template-dms-demo-'))
  for (const folder of ['src', 'content', 'frontend-vue']) {
    cpSync(join(cwd, 'demo', folder), join(source, folder), {
      recursive: true,
      filter: (path) => !/node_modules|\.dms-types/.test(path),
    })
  }
  await mustRun('pnpm', ['-s', 'demo:sync', source], { cwd })
  const status = await mustRun('git', ['status', '--porcelain', 'demo'], { cwd })
  assert.equal(status.stdout.trim(), '', 'demo/ is unchanged')
  assert.ok(
    existsSync(join(cwd, 'demo/frontend-vue/.dms-types/tsconfig.json')),
    'the sync keeps the types pnpm install generated'
  )
})
