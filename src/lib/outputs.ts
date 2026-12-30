import { z } from 'zod'

// What each tool returns as structuredContent. Loose on purpose: notebooks
// come from the app too, and an extra field must never fail a read.
const summary = z.looseObject({
  id: z.string(), title: z.string(), subject: z.string(),
  created_at: z.string(), updated_at: z.string(), page_count: z.number(),
  pending_sync: z.boolean().describe('True while the app has not imported everything yet.')
})
const next_offset = z.number().optional().describe('Pass as `offset` to get more.')
const deviceResult = z.looseObject({ ok: z.boolean(), peer: z.string().optional(), message: z.string().optional() })

export const outputs: Record<string, z.ZodObject> = {
  create_notebook: z.looseObject({
    success: z.boolean(), notebook_id: z.string(), title: z.string(), subject: z.string(),
    subject_is_new: z.boolean(), pages: z.number(), message: z.string()
  }),
  append_to_notebook: z.looseObject({
    success: z.boolean(), notebook_id: z.string(), pages_added: z.number(),
    total_pages: z.number(), message: z.string()
  }),
  list_notebooks: z.looseObject({ count: z.number(), notebooks: z.array(summary), next_offset }),
  list_subjects: z.looseObject({
    count: z.number(), subjects: z.array(z.looseObject({ subject: z.string(), count: z.number() }))
  }),
  read_notebook: z.looseObject({
    id: z.string(), title: z.string(), subject: z.string(), updated_at: z.string(),
    total_pages: z.number(), next_page_start: z.number().optional(),
    pages: z.array(z.looseObject({ id: z.string(), index: z.number(), blocks: z.array(z.looseObject({ type: z.string() })) })).optional(),
    markdown: z.string().optional()
  }),
  search_notes: z.looseObject({
    query: z.string(), count: z.number(), next_offset,
    results: z.array(z.looseObject({
      notebook_id: z.string(), title: z.string(), subject: z.string(), title_match: z.boolean(),
      matching_pages: z.array(z.looseObject({ index: z.number(), preview: z.string() }))
    }))
  }),
  delete_notebook: z.looseObject({ success: z.boolean(), notebook_id: z.string(), message: z.string() }),
  pair_ipad: deviceResult,
  list_paired_ipads: z.looseObject({
    paired: z.array(z.string()), reachable: z.boolean(),
    nearby: z.array(z.looseObject({ peer: z.string(), paired: z.boolean() }))
  }),
  forget_ipad: deviceResult
}
