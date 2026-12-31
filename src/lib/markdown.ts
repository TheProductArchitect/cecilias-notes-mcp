import { Block, Inkbook } from '../types'

function blockToMarkdown(b: Block): string {
  switch (b.type) {
    case 'heading': return `${'#'.repeat(b.level + 1)} ${b.content}`
    case 'paragraph': return b.content
    case 'list':
      return b.items.map((item, i) => (b.style === 'numbered' ? `${i + 1}. ` : '- ') + item).join('\n')
    case 'code': {
      // A fence longer than any run of backticks inside the code.
      const longest = Math.max(2, ...(b.content.match(/`+/g) ?? []).map(r => r.length))
      const fence = '`'.repeat(longest + 1)
      return `${fence}${b.language ?? ''}\n${b.content}\n${fence}`
    }
    case 'quote':
      return b.content.split('\n').map(l => `> ${l}`).join('\n') +
        (b.attribution ? `\n>\n> — ${b.attribution}` : '')
    case 'callout':
      return `> **${b.kind}:** ${b.content.split('\n').join('\n> ')}`
    case 'divider': return '---'
  }
}

/** Compact text form of a notebook. Page numbers are 0-based, like the tools. */
export function notebookToMarkdown(nb: Inkbook): string {
  return [
    `# ${nb.title}`,
    ...nb.pages.map(p =>
      [`<!-- page ${p.index} -->`, ...p.blocks.map(blockToMarkdown)].join('\n\n'))
  ].join('\n\n') + '\n'
}
