import { ToolDefinition } from './index'
import { validate, readNotebookSchema } from '../lib/validate'
import { readNotebookById } from '../lib/inkbook'
import { notebookToMarkdown } from '../lib/markdown'
import { Inkbook, ReadNotebookInput } from '../types'

function shape(notebook: Inkbook, input: ReadNotebookInput) {
  const start = input.page_start ?? 0
  const pages = notebook.pages.slice(start, start + (input.page_count ?? notebook.pages.length))
  const end = start + pages.length
  const paging = {
    total_pages: notebook.pages.length,
    ...(end < notebook.pages.length && pages.length > 0 ? { next_page_start: end } : {})
  }
  if (input.format !== 'markdown') return { ...notebook, pages, ...paging }
  const { id, title, subject, updated_at } = notebook
  return { id, title, subject, updated_at, ...paging, markdown: notebookToMarkdown({ ...notebook, pages }) }
}

export const readNotebook: ToolDefinition = {
  schema: {
    name: 'read_notebook',
    description: [
      'Read the full content of a notebook by its UUID.',
      'Falls back to Inbox if the MCP mirror does not yet have the notebook.',
      'Returns the .inkbook JSON including all pages and blocks, or compact text',
      'with format "markdown". For long notebooks use page_start / page_count.'
    ].join('\n'),
    input: readNotebookSchema
  },

  handler: async (args: unknown) => {
    const validation = validate(readNotebookSchema, args)
    if (!validation.success) {
      return { content: [{ type: 'text' as const, text: validation.error }], isError: true }
    }
    const input = validation.data

    try {
      const notebook = readNotebookById(input.notebook_id)
      return {
        content: [{
          type: 'text' as const,
          text: JSON.stringify(shape(notebook, input), null, 2)
        }]
      }
    } catch {
      return {
        content: [{
          type: 'text' as const,
          text: `Notebook ${input.notebook_id} not found. Use list_notebooks to see available notebooks.`
        }],
        isError: true
      }
    }
  }
}
