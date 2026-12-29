import * as fs from 'fs'
import * as path from 'path'
import { randomUUID } from 'crypto'

/** Match Swift's UUID().uuidString casing so app-written and MCP-written
 *  files use identical filenames on case-sensitive volumes. */
function newId(): string {
  return randomUUID().toUpperCase()
}
import {
  Inkbook, Page, Block, AgentInfo,
  CoverTone, PageTemplate, PageSize,
  INKBOOK_SCHEMA_URL, INKBOOK_SCHEMA_VERSION,
  NotebookSummary, SearchResult
} from '../types'
import {
  getInboxRoot,
  getMcpNotebooksRoot,
  getMcpNotebookPath,
  getInboxNotebookPath,
  getInboxRequestPath,
  getUniqueInboxTitlePath,
  findInboxNotebookPaths
} from './icloud'

// ── Read ────────────────────────────────────────────────────────────────────

export function readInkbookFile(filePath: string): Inkbook {
  if (!fs.existsSync(filePath)) {
    throw new Error(`File not found: ${filePath}`)
  }
  const raw = fs.readFileSync(filePath, 'utf-8')
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error(`Malformed .inkbook file: ${path.basename(filePath)}`)
  }
  const nb = parsed as Inkbook
  if (nb.version !== INKBOOK_SCHEMA_VERSION) {
    throw new Error(
      `Unsupported .inkbook version: ${nb.version}. ` +
      `This tool supports version ${INKBOOK_SCHEMA_VERSION}.`
    )
  }
  return nb
}

/**
 * Combine the app's mirror with whatever is still queued in the Inbox.
 *
 * The mirror wins for metadata and for every page it already has (the app is
 * authoritative). Queued pages it lacks are added by page id. Without this, a
 * second append made before the app imported the first would start from the
 * stale mirror and overwrite the queued file, losing the first append.
 */
function mergeQueued(
  mirror: Inkbook | null,
  queued: Inkbook[]
): { notebook: Inkbook; pending: boolean } | null {
  const ordered = [...queued].sort(
    (a, b) => new Date(a.updated_at).getTime() - new Date(b.updated_at).getTime()
  )
  const base = mirror ?? ordered[ordered.length - 1]
  if (!base) return null

  const byIndex = (a: Page, b: Page) => a.index - b.index
  const pages = [...base.pages].sort(byIndex)
  const seen = new Set(pages.map(p => p.id.toLowerCase()))
  let pending = mirror === null
  for (const nb of ordered) {
    for (const page of [...nb.pages].sort(byIndex)) {
      const key = page.id.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      pages.push(page)
      pending = true
    }
  }
  return {
    notebook: { ...base, pages: pages.map((p, index) => ({ ...p, index })) },
    pending
  }
}

function tryRead(filePath: string): Inkbook | null {
  try { return readInkbookFile(filePath) } catch { return null }
}

/**
 * Resolve a notebook by id: the app-maintained mirror plus any pages still
 * waiting in the Inbox.
 */
export function readNotebookById(notebookId: string): Inkbook {
  const mirrorPath = getMcpNotebookPath(notebookId)
  // A mirror that exists but can't be read must surface as an error, not be
  // treated as missing — an append would otherwise build on partial content.
  const mirror = fs.existsSync(mirrorPath) ? readInkbookFile(mirrorPath) : null
  const queued = findInboxNotebookPaths(notebookId)
    .map(tryRead)
    .filter((nb): nb is Inkbook => nb !== null)
  const merged = mergeQueued(mirror, queued)
  if (!merged) throw new Error(`Notebook ${notebookId} not found`)
  return merged.notebook
}

// ── Atomic write ────────────────────────────────────────────────────────────

/** The iPad app's importer rejects `.inkbook` files above this size
 *  (CeciliasNotesParser.maxFileBytes). Refusing here gives the agent an
 *  actionable error instead of a file that silently never imports. */
export const MAX_INKBOOK_BYTES = 32 * 1024 * 1024

function writeJsonAtomic(filePath: string, data: unknown): void {
  const json = JSON.stringify(data, null, 2)
  const bytes = Buffer.byteLength(json, 'utf-8')
  if (bytes > MAX_INKBOOK_BYTES) {
    throw new Error(
      `Notebook is ${(bytes / 1024 / 1024).toFixed(1)} MB — the app imports files up to ` +
      `${MAX_INKBOOK_BYTES / 1024 / 1024} MB. Split the content across several notebooks ` +
      `or append in smaller batches.`
    )
  }
  const tmpPath = `${filePath}.tmp`
  fs.writeFileSync(tmpPath, json, 'utf-8')
  fs.renameSync(tmpPath, filePath)
}

// ── Agent attribution ───────────────────────────────────────────────────────

/**
 * Attribution for the `written_by` field. Always uses the caller-supplied
 * agent_name (trimmed) and falls back to a neutral default so the package
 * doesn't claim a specific model/vendor wrote a notebook.
 */
export function resolveAgentName(agentName?: string): string {
  const trimmed = agentName?.trim()
  return trimmed && trimmed.length > 0 ? trimmed : 'AI agent'
}

// ── Create ──────────────────────────────────────────────────────────────────

export function buildNotebook(params: {
  title: string
  subject: string
  cover_tone?: CoverTone
  page_template?: PageTemplate
  page_size?: PageSize
  agent: AgentInfo
}): Inkbook {
  const now = new Date().toISOString()
  return {
    $schema: INKBOOK_SCHEMA_URL,
    version: INKBOOK_SCHEMA_VERSION,
    id: newId(),
    title: params.title,
    subject: params.subject,
    created_at: now,
    updated_at: now,
    cover_tone: params.cover_tone,
    // page_template intentionally left undefined when caller omits it so the
    // iPad app's "blank" default (v1.2 importer) applies. Pass an explicit
    // value when the notebook should be ruled / grid / cornell / music.
    page_template: params.page_template,
    page_size: params.page_size ?? 'a4',
    agent: params.agent,
    pages: []
  }
}

export function buildPage(blocks: Block[], index: number): Page {
  return {
    id: newId(),
    index,
    created_at: new Date().toISOString(),
    blocks: blocks.map(b => ({ ...b, id: newId() }))
  }
}

/**
 * Brand-new notebook → Inbox under a non-colliding title-based filename.
 */
export function writeNewNotebookToInbox(notebook: Inkbook): string {
  const filePath = getUniqueInboxTitlePath(notebook.title)
  notebook.updated_at = new Date().toISOString()
  notebook.mcp_action = 'create'
  writeJsonAtomic(filePath, notebook)
  return filePath
}

/**
 * Updated notebook (append) → Inbox keyed by UUID.
 * Records the base updated_at so the app can detect divergence
 * with iPad-side edits and avoid clobbering them.
 */
export function writeUpdatedNotebookToInbox(
  notebook: Inkbook,
  baseUpdatedAt: string
): string {
  const filePath = getInboxNotebookPath(notebook.id)
  notebook.updated_at = new Date().toISOString()
  notebook.base_updated_at = baseUpdatedAt
  notebook.mcp_action = 'append'
  writeJsonAtomic(filePath, notebook)
  return filePath
}

export function writeDeleteRequest(notebookId: string): string {
  getInboxRoot()
  // Drop queued writes first: one imported after the delete request was
  // processed would bring the notebook straight back.
  for (const queued of findInboxNotebookPaths(notebookId)) {
    try { fs.rmSync(queued, { force: true }) } catch {}
  }
  const filePath = getInboxRequestPath(`delete_notebook_request_${notebookId}.json`)
  const payload = { action: 'delete_notebook', notebook_id: notebookId }
  writeJsonAtomic(filePath, payload)
  return filePath
}

// ── List ────────────────────────────────────────────────────────────────────

function summaryFromNotebook(nb: Inkbook, pendingSync: boolean): NotebookSummary {
  return {
    id: nb.id,
    title: nb.title,
    subject: nb.subject,
    created_at: nb.created_at,
    updated_at: nb.updated_at,
    page_count: nb.pages.length,
    page_size: nb.page_size,
    page_template: nb.page_template,
    agent: nb.agent
      ? { written_by: nb.agent.written_by, model: nb.agent.model }
      : null,
    pending_sync: pendingSync
  }
}

function readDirSafe(dir: string): string[] {
  try {
    return fs.readdirSync(dir).filter(f => f.endsWith('.inkbook'))
  } catch {
    return []
  }
}

/** Every visible notebook, mirror and queued pages combined. */
function loadAllNotebooks(): Array<{ notebook: Inkbook; pending: boolean }> {
  const sources = new Map<string, { mirror: Inkbook | null; queued: Inkbook[] }>()
  const load = (root: () => string, add: (nb: Inkbook) => void) => {
    let dir: string
    try { dir = root() } catch { return }
    for (const file of readDirSafe(dir)) {
      const nb = tryRead(path.join(dir, file))
      if (nb) add(nb)
    }
  }
  const entry = (nb: Inkbook) => {
    const key = nb.id.toLowerCase()
    let e = sources.get(key)
    if (!e) { e = { mirror: null, queued: [] }; sources.set(key, e) }
    return e
  }
  load(getMcpNotebooksRoot, nb => { entry(nb).mirror = nb })
  load(getInboxRoot, nb => { entry(nb).queued.push(nb) })

  return [...sources.values()]
    .map(s => mergeQueued(s.mirror, s.queued))
    .filter((m): m is { notebook: Inkbook; pending: boolean } => m !== null)
}

export function listAllNotebooks(): NotebookSummary[] {
  return loadAllNotebooks()
    .map(({ notebook, pending }) => summaryFromNotebook(notebook, pending))
    .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())
}

// ── Search ──────────────────────────────────────────────────────────────────

export function searchNotebooks(query: string, subjectFilter?: string): SearchResult[] {
  const q = query.toLowerCase()
  const subj = subjectFilter?.toLowerCase()
  const results: SearchResult[] = []

  const notebooks = loadAllNotebooks()
    .map(({ notebook }) => notebook)
    .filter(nb => !subj || nb.subject.toLowerCase() === subj)
    .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())

  for (const nb of notebooks) {
    const titleMatch = nb.title.toLowerCase().includes(q)
    const matchingPages: Array<{ index: number; preview: string }> = []

    for (const page of nb.pages) {
      for (const block of page.blocks) {
        const text = blockToPlainText(block)
        if (text.toLowerCase().includes(q)) {
          matchingPages.push({
            index: page.index,
            preview: text.substring(0, 160)
          })
          break
        }
      }
    }

    if (titleMatch || matchingPages.length > 0) {
      results.push({
        notebook_id: nb.id,
        title: nb.title,
        subject: nb.subject,
        title_match: titleMatch,
        matching_pages: matchingPages
      })
    }
  }

  return results
}

// ── Subjects ────────────────────────────────────────────────────────────────

export interface SubjectSummary {
  subject: string
  count: number
}

/**
 * Returns the unique set of subjects currently in use across every notebook
 * the MCP can see (mirror + Inbox, deduped by notebook id), sorted by count
 * descending then alphabetically. The empty-string subject is filtered out —
 * v1.2 of the app treats it as "uncategorised" and shouldn't be steered to.
 */
export function listAllSubjects(): SubjectSummary[] {
  const counts = new Map<string, number>()
  for (const nb of listAllNotebooks()) {
    const s = nb.subject?.trim()
    if (!s) continue
    counts.set(s, (counts.get(s) ?? 0) + 1)
  }
  return [...counts.entries()]
    .map(([subject, count]) => ({ subject, count }))
    .sort((a, b) => b.count - a.count || a.subject.localeCompare(b.subject))
}

/** Case-insensitive membership check used to decide whether to warn on stderr. */
export function isNewSubject(subject: string): boolean {
  const wanted = subject.trim().toLowerCase()
  if (!wanted) return false
  return !listAllSubjects().some(s => s.subject.toLowerCase() === wanted)
}

function blockToPlainText(block: Block): string {
  switch (block.type) {
    case 'heading':
    case 'paragraph':
    case 'code':
    case 'quote':
    case 'callout':
      return block.content
    case 'list':
      return block.items.join('\n')
    case 'divider':
      return ''
  }
}
