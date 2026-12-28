// The few long texts in the guide (privacy, licences) are written in Markdown: this draws the part of it that they use. Nothing in it can be clicked; an address
// is written out after its words.
import { h } from '../editor/dom.ts'

/** **bold**, _slanted_, *slanted*, `code` and [words](address). */
function words(line: string): Array<Node | string> {
  const out: Array<Node | string> = []
  let rest = line
  while (rest) {
    const m = /\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\((https?:[^)]+)\)|(?<![\w*])[*_]([^*_\s](?:[^*_]*[^*_\s])?)[*_](?![\w*])/.exec(rest)
    if (!m) break
    if (m.index) out.push(rest.slice(0, m.index))
    out.push(m[1] ? h('b', {}, ...words(m[1])) : m[2] ? h('code', { text: m[2] }) : m[3] ? `${m[3]}${m[4].includes(m[3]) ? '' : ` (${m[4].replace(/^https?:\/\//, '')})`}` : h('em', { text: m[5] }))
    rest = rest.slice(m.index + m[0].length)
  }
  if (rest) out.push(rest)
  return out
}

export function drawText(markdown: string): HTMLElement {
  const root = h('div', { class: 'long' })
  let list: HTMLElement | null = null
  let table: HTMLElement | null = null
  const lines = markdown.replace(/\r/g, '').split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const cells = /^\|(.*)\|\s*$/.exec(line)?.[1].split('|').map((c) => c.trim())
    if (!cells) table = null
    if (!/^[-*] /.test(line)) list = null
    if (!line.trim()) continue
    if (cells) {
      if (cells.every((c) => /^:?-+:?$/.test(c))) continue
      if (!table) root.append((table = h('table', {}, h('tr', {}, ...cells.map((c) => h('th', {}, ...words(c)))))))
      else table.append(h('tr', {}, ...cells.map((c) => h('td', {}, ...words(c)))))
    } else if (/^#+ /.test(line)) root.append(h('h4', {}, ...words(line.replace(/^#+ /, ''))))
    else if (/^[-*] /.test(line)) {
      if (!list) root.append((list = h('ul', {})))
      list.append(h('li', {}, ...words(line.slice(2))))
    } else if (/^```/.test(line)) {
      const code: string[] = []
      while (++i < lines.length && !/^```/.test(lines[i])) code.push(lines[i])
      root.append(h('pre', { text: code.join('\n') }))
    } else {
      // lines that follow each other are one paragraph
      const p = [line]
      while (i + 1 < lines.length && lines[i + 1].trim() && !/^([-*#|]|```)/.test(lines[i + 1])) p.push(lines[++i])
      root.append(h('p', {}, ...words(p.join(' '))))
    }
  }
  return root
}
