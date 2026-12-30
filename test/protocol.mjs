#!/usr/bin/env node
// Protocol test: the same server, spoken to by a 2026-07-28 client and by a
// client that still opens with the older initialize handshake.
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const SERVER = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'index.js')
const READ_ONLY = ['list_notebooks', 'list_paired_ipads', 'list_subjects', 'read_notebook', 'search_notes']
const DESTRUCTIVE = ['delete_notebook', 'forget_ipad']

async function run(mode, era) {
  const tmp = mkdtempSync(join(tmpdir(), 'cecilias-notes-mcp-protocol-'))
  const client = new Client({ name: 'protocol-test', version: '0.0.0' }, { versionNegotiation: { mode } })
  const pass = msg => console.log(`✓ [${era}] ${msg}`)
  try {
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: [SERVER],
      env: { ...process.env, CECILIAS_NOTES_CONTAINER: tmp, CECILIAS_NOTES_DISABLE_MULTIPEER: '1' }
    }))
    assert.equal(client.getProtocolEra(), era)
    assert.match(client.getInstructions() ?? '', /list_subjects/)
    pass(`connects on ${client.getNegotiatedProtocolVersion()} and sends instructions`)

    const { tools } = await client.listTools()
    assert.equal(tools.length, 10)
    for (const t of tools) {
      assert.ok(t.title && t.annotations && t.outputSchema, `${t.name} is missing metadata`)
      assert.equal(t.annotations.readOnlyHint, READ_ONLY.includes(t.name), t.name)
      assert.equal(t.annotations.destructiveHint, DESTRUCTIVE.includes(t.name), t.name)
    }
    pass('every tool has a title, safety hints and an output schema')

    // The client validates structuredContent against outputSchema itself.
    const call = async (name, args = {}) => {
      const r = await client.callTool({ name, arguments: args })
      assert.ok(!r.isError, `${name}: ${r.content?.[0]?.text}`)
      assert.deepEqual(r.structuredContent, JSON.parse(r.content[0].text), name)
      return r.structuredContent
    }
    const ids = []
    for (const title of ['One', 'Two', 'Three']) {
      const made = await call('create_notebook', {
        title, subject: 'physics', pages: [
          [{ type: 'heading', level: 1, content: 'Motion' },
            { type: 'list', style: 'numbered', items: ['push', 'pull'] },
            { type: 'code', content: '```\nnested\n```', language: 'md' }],
          [{ type: 'quote', content: 'F = ma', attribution: 'Newton' }, { type: 'divider' },
            { type: 'callout', kind: 'tip', content: 'Draw it' }]
        ]
      })
      ids.push(made.notebook_id)
    }
    await call('append_to_notebook', { notebook_id: ids[0], pages: [[{ type: 'paragraph', content: 'extra' }]] })
    await call('list_subjects')
    await call('list_paired_ipads', { discover_ms: 0 })
    pass('structured results match the text and their schemas')

    const seen = []
    let offset = 0
    do {
      const page = await call('list_notebooks', { limit: 2, offset })
      assert.equal(page.count, 3)
      seen.push(...page.notebooks.map(n => n.id))
      offset = page.next_offset
    } while (offset !== undefined)
    assert.deepEqual([...seen].sort(), [...ids].sort())
    const found = await call('search_notes', { query: 'motion', limit: 1 })
    assert.deepEqual([found.count, found.results.length, found.next_offset], [3, 1, 1])
    pass('paging returns every notebook once')

    const md = await call('read_notebook', { notebook_id: ids[0], format: 'markdown', page_start: 0, page_count: 1 })
    assert.match(md.markdown, /# One[\s\S]*## Motion[\s\S]*1\. push\n2\. pull[\s\S]*````md\n```\nnested\n```\n````/)
    assert.deepEqual([md.total_pages, md.next_page_start], [3, 1])
    assert.equal((await call('read_notebook', { notebook_id: ids[0] })).pages.length, 3)
    pass('read_notebook returns Markdown and page ranges')

    const { resources } = await client.listResources()
    assert.equal(resources.length, 3)
    const res = await client.readResource({ uri: `cecilias-notes://notebooks/${ids[1]}` })
    assert.match(res.contents[0].text, /# Two[\s\S]*> F = ma/)
    for (const bad of ['..%2F..%2Fetc%2Fpasswd', 'not-an-id', '00000000-0000-4000-8000-000000000000']) {
      await assert.rejects(client.readResource({ uri: `cecilias-notes://notebooks/${bad}` }), undefined, bad)
    }
    pass('notebooks are readable as resources; bad ids are refused')

    const { prompts } = await client.listPrompts()
    assert.equal(prompts.length, 3)
    const prompt = await client.getPrompt({ name: 'study_guide', arguments: { topic: 'motion' } })
    assert.match(prompt.messages[0].content.text, /motion/)
    pass('prompts are listed and filled in')

    const invalid = await client.callTool({ name: 'read_notebook', arguments: { notebook_id: 'nope' } })
    assert.equal(invalid.isError, true)
    assert.match(invalid.content[0].text, /UUID/i)
    const missing = await client.callTool({
      name: 'read_notebook', arguments: { notebook_id: '00000000-0000-4000-8000-000000000000' } })
    assert.equal(missing.isError, true)
    pass('mistakes come back as tool errors the model can correct')

    await call('delete_notebook', { notebook_id: ids[2] })
    pass('delete_notebook reports its result')
  } finally {
    await client.close().catch(() => {})
    rmSync(tmp, { recursive: true, force: true })
  }
}

await run({ pin: '2026-07-28' }, 'modern')
await run('legacy', 'legacy')
console.log('\n✓ protocol checks passed')
