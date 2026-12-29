#!/usr/bin/env node
// Pending-write contract: what the server must do between writing to the
// Inbox and the app mirroring the result back.
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { mkdtempSync, mkdirSync, rmSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const SERVER = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'index.js')
let failed = 0
const check = (ok, msg) => { console.log(`${ok ? '✓' : '✗'} ${msg}`); if (!ok) failed++ }

async function withServer(fn) {
  const root = mkdtempSync(join(tmpdir(), 'cn-mcp-pending-'))
  const client = new Client({ name: 'pending-test', version: '0' }, { capabilities: {} })
  try {
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: [SERVER], stderr: 'ignore',
      env: { ...process.env, CECILIAS_NOTES_CONTAINER: root, CECILIAS_NOTES_DISABLE_MULTIPEER: '1' }
    }))
    const call = async (name, args) => {
      const r = await client.callTool({ name, arguments: args })
      if (r.isError) throw new Error(r.content[0].text)
      return JSON.parse(r.content[0].text)
    }
    await fn(call, root)
  } finally {
    await client.close().catch(() => {})
    rmSync(root, { recursive: true, force: true })
  }
}
const page = t => [{ type: 'paragraph', content: t }]
const texts = nb => nb.pages.map(p => p.blocks[0].content)
const inbox = root => readdirSync(join(root, 'Inbox'))
const mirror = (root, nb) => {
  const dir = join(root, 'MCP', 'notebooks'); mkdirSync(dir, { recursive: true })
  const { mcp_action, base_updated_at, ...clean } = nb
  writeFileSync(join(dir, `${nb.id}.inkbook`), JSON.stringify(clean))
}

await withServer(async (call, root) => {
  const { notebook_id: id } = await call('create_notebook', { title: 'A', pages: [page('one')] })
  await call('append_to_notebook', { notebook_id: id, pages: [page('two')] })
  await call('append_to_notebook', { notebook_id: id, pages: [page('three')] })
  check(JSON.stringify(texts(await call('read_notebook', { notebook_id: id }))) === '["one","two","three"]',
    'two appends before the app imports anything keep every page')
})

await withServer(async (call, root) => {
  const { notebook_id: id } = await call('create_notebook', { title: 'B', pages: [page('one')] })
  mirror(root, await call('read_notebook', { notebook_id: id }))
  for (const f of inbox(root)) rmSync(join(root, 'Inbox', f))
  await call('append_to_notebook', { notebook_id: id, pages: [page('two')] })
  await call('append_to_notebook', { notebook_id: id, pages: [page('three')] })
  const queued = JSON.parse(readFileSync(join(root, 'Inbox', `${id}.inkbook`), 'utf8'))
  check(JSON.stringify(texts(queued)) === '["one","two","three"]',
    'two appends to a mirrored notebook both reach the queued file')
  check(new Set(queued.pages.map(p => p.id)).size === 3 && queued.pages.every((p, i) => p.index === i),
    'queued pages have unique ids and sequential indices')
  const { notebooks } = await call('list_notebooks', {})
  check(notebooks.length === 1 && notebooks[0].page_count === 3 && notebooks[0].pending_sync === true,
    'list_notebooks counts queued pages and flags pending_sync')
  check((await call('search_notes', { query: 'three' })).count === 1, 'search_notes finds queued pages')

  mirror(root, queued)
  const after = await call('read_notebook', { notebook_id: id })
  check(after.pages.length === 3, 'an already-imported queue file does not duplicate pages')
  check((await call('list_notebooks', {})).notebooks[0].pending_sync === false,
    'pending_sync clears once the mirror has caught up')
})

await withServer(async (call, root) => {
  const { notebook_id: id } = await call('create_notebook', { title: 'C', pages: [page('one')] })
  await call('append_to_notebook', { notebook_id: id, pages: [page('two')] })
  await call('delete_notebook', { notebook_id: id })
  check(inbox(root).every(f => !f.endsWith('.inkbook')), 'deleting a queued notebook removes its queued files')
  check(inbox(root).length === 1, 'the delete request itself is queued')
})

if (failed) { console.error(`\n✗ ${failed} failed`); process.exit(1) }
console.log('\n✓ pending-write checks passed')
