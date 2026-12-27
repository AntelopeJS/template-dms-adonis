import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  collections,
  connections,
  copyProject,
  databases,
  DEFAULT_DATABASE,
  mongosh,
  run,
  serve,
  sleep,
  withMongo,
  withServer,
  writeEnv,
  type Mongo,
} from './stack.ts'

await test('missing-env', async (t) => {
  const project = copyProject()
  t.after(() => project.remove())
  const started = await run('node', ['ace', 'serve'], { cwd: project.dir, timeoutMs: 60_000 })
  assert.notEqual(started.code, 0, 'the process failed')
  assert.notEqual(started.code, null, 'the process exited by itself')
  assert.match(started.output, /Missing environment variable "APP_KEY"/)
  assert.match(started.output, /Missing environment variable "MONGODB_URL"/)
  assert.doesNotMatch(started.output, /started HTTP server/)
})

await test('mongo-unreachable', async (t) => {
  const project = copyProject()
  t.after(() => project.remove())
  await withMongo(async (mongo) => {
    await writeEnv(project.dir, mongo, { MONGODB_URL: 'mongodb://127.0.0.1:1' })
    const started = await run('node', ['ace', 'serve'], { cwd: project.dir, timeoutMs: 120_000 })
    assert.notEqual(started.code, 0, 'the process failed')
    assert.notEqual(started.code, null, 'the process exited by itself')
    assert.match(started.output, /ModuleManager\.constructAll|constructModules/)
    assert.doesNotMatch(started.output, /started HTTP server/)
    const names = await databases(mongo)
    assert.ok(!names.includes(DEFAULT_DATABASE), 'MongoDB received no database')
  })
})

const SERVER_APP_NAME = 'template-restart-persistence'

/** Reads the server's connection count until it reaches 0 or five seconds pass, so a close still in flight is not counted. */
async function settledConnections(mongo: Mongo): Promise<number> {
  let latest = await connections(mongo, SERVER_APP_NAME)
  for (let attempt = 0; attempt < 10 && latest !== 0; attempt += 1) {
    await sleep(500)
    latest = await connections(mongo, SERVER_APP_NAME)
  }
  return latest
}

await test('restart-persistence', async (t) => {
  const project = copyProject()
  t.after(() => project.remove())
  await withMongo(async (mongo) => {
    const ports = await writeEnv(project.dir, mongo, {
      MONGODB_URL: `${mongo.url}/?appName=${SERVER_APP_NAME}`,
    })
    const first = await serve(project.dir, ports)
    try {
      assert.ok((await connections(mongo, SERVER_APP_NAME)) > 0, 'the server holds connections')
      const marked = await mongosh(
        mongo,
        `db.getSiblingDB('${DEFAULT_DATABASE}').getCollection('test_marker').insertOne({ _id: 'kept' }).acknowledged`
      )
      assert.equal(marked, 'true')
    } finally {
      assert.equal(await first.stop(), true, 'SIGINT ended the server')
    }
    assert.equal(await settledConnections(mongo), 0, 'every connection of the server is closed')
    const before = await collections(mongo, DEFAULT_DATABASE)
    await withServer(project.dir, ports, async () => {
      const marker = await mongosh(
        mongo,
        `JSON.stringify(db.getSiblingDB('${DEFAULT_DATABASE}').getCollection('test_marker').findOne({ _id: 'kept' }))`
      )
      assert.match(marker, /"_id":"kept"/, 'the marker survived the restart')
      const after = await collections(mongo, DEFAULT_DATABASE)
      assert.deepEqual(
        before.filter((name) => !after.includes(name)),
        [],
        'the second start lost no collection of the first'
      )
    })
  })
})
