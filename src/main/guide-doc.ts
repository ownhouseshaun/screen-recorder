import { crc32, deflateRawSync } from 'node:zlib'

/** A finished guide, ready to be written: the pictures have their marks drawn in and what is private taken out. */
export interface GuideDoc {
  title: string
  intro: string
  steps: Array<{ text: string; jpeg: Uint8Array; width: number; height: number }>
}

const xml = (s: string): string => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// ---------- web page (and, printed, the PDF) ----------

/** One file with everything in it. It asks for nothing from anywhere, and has no scripts. */
export function guideHtml(d: GuideDoc): string {
  const para = (s: string): string => xml(s).split(/\n{2,}/).map((p) => `<p>${p.replace(/\n/g, '<br>')}</p>`).join('')
  const step = (s: GuideDoc['steps'][number], i: number): string =>
    `<li class="step"><div class="say"><span class="n">${i + 1}</span><div>${para(s.text)}</div></div>` +
    `<img alt="Step ${i + 1}" width="${s.width}" height="${s.height}" src="data:image/jpeg;base64,${Buffer.from(s.jpeg).toString('base64')}"></li>`
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>${xml(d.title)}</title>
<style>
  @page { size: A4; margin: 16mm 15mm 18mm; }
  * { box-sizing: border-box; }
  body { margin: 0 auto; max-width: 860px; padding: 40px 24px 64px; font: 16px/1.5 'Segoe UI', system-ui, -apple-system, 'Helvetica Neue', Arial, sans-serif; color: #1b1f27; background: #fff; }
  h1 { font-size: 30px; line-height: 1.2; margin: 0 0 10px; overflow-wrap: anywhere; }
  .intro { color: #4a5262; margin: 0 0 6px; }
  .count { color: #737c8c; font-size: 13.5px; margin: 0 0 30px; }
  ol { list-style: none; margin: 0; padding: 0; }
  .step { margin: 0 0 34px; break-inside: avoid; page-break-inside: avoid; }
  .say { display: flex; gap: 14px; align-items: flex-start; margin-bottom: 12px; }
  .say p { margin: 3px 0 6px; font-size: 17px; overflow-wrap: anywhere; }
  .n { flex: none; width: 32px; height: 32px; border-radius: 50%; background: #e23b3b; color: #fff; font-weight: 700; display: grid; place-items: center; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  img { display: block; max-width: 100%; height: auto; border: 1px solid #d5dae3; border-radius: 8px; }
  @media print { body { max-width: none; padding: 0; } img { max-height: 92mm; width: auto; } .step { margin-bottom: 7mm; } .say { margin-bottom: 2.5mm; } }
</style>
</head>
<body>
<h1>${xml(d.title)}</h1>
${d.intro.trim() ? `<div class="intro">${para(d.intro)}</div>\n` : ''}<p class="count">${d.steps.length} step${d.steps.length === 1 ? '' : 's'}</p>
<ol>
${d.steps.map(step).join('\n')}
</ol>
</body>
</html>
`
}

// ---------- Word ----------

interface Entry {
  name: string
  data: Uint8Array
}

/** A plain zip file (which is what a Word file is). */
export function zip(entries: Entry[]): Buffer {
  const parts: Buffer[] = []
  const index: Buffer[] = []
  let at = 0
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8')
    const raw = Buffer.from(e.data)
    const packed = /\.jpe?g$/i.test(e.name) ? raw : deflateRawSync(raw)
    const method = packed === raw ? 0 : 8
    const crc = crc32(raw) >>> 0
    const head = Buffer.alloc(30)
    head.writeUInt32LE(0x04034b50, 0)
    head.writeUInt16LE(20, 4)
    head.writeUInt16LE(0x0800, 6) // names are UTF-8
    head.writeUInt16LE(method, 8)
    head.writeUInt16LE(0x21, 12) // 1 January 1980: a guide made twice is the same file
    head.writeUInt32LE(crc, 14)
    head.writeUInt32LE(packed.length, 18)
    head.writeUInt32LE(raw.length, 22)
    head.writeUInt16LE(name.length, 26)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0)
    entry.writeUInt16LE(20, 4)
    head.copy(entry, 6, 4, 30)
    entry.writeUInt32LE(at, 42)
    parts.push(head, name, packed)
    index.push(entry, name)
    at += head.length + name.length + packed.length
  }
  const list = Buffer.concat(index)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(list.length, 12)
  end.writeUInt32LE(at, 16)
  return Buffer.concat([...parts, list, end])
}

/** Word measures pictures in EMU: 360000 to a centimetre. Two steps fit on an A4 page. */
const CM = 360000
const MOST_WIDTH = 15
const MOST_HEIGHT = 12

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"'
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'

export function guideDocx(d: GuideDoc): Buffer {
  const run = (s: string): string => s.split('\n').map((line) => `<w:t xml:space="preserve">${xml(line)}</w:t>`).join('<w:br/>')
  const paras = (s: string, style: string, extra = ''): string =>
    s.split(/\n{2,}/).map((p, i) => `<w:p><w:pPr><w:pStyle w:val="${i ? 'StepMore' : style}"/>${extra}</w:pPr><w:r>${run(p)}</w:r></w:p>`).join('')
  const picture = (s: GuideDoc['steps'][number], i: number): string => {
    let w = Math.min(MOST_WIDTH, (s.width / 96) * 2.54)
    if ((w * s.height) / s.width > MOST_HEIGHT) w = (MOST_HEIGHT * s.width) / s.height
    const [cx, cy] = [Math.round(w * CM), Math.round(((w * s.height) / s.width) * CM)]
    return `<w:p><w:pPr><w:pStyle w:val="StepPicture"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${i + 1}" name="Step ${i + 1}" descr="Picture of step ${i + 1}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${i + 1}" name="step${i + 1}.jpg"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdPic${i + 1}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:ln w="9525"><a:solidFill><a:srgbClr val="D5DAE3"/></a:solidFill></a:ln></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`
  }
  const body = [
    `<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r>${run(d.title)}</w:r></w:p>`,
    d.intro.trim() ? d.intro.trim().split(/\n{2,}/).map((p) => `<w:p><w:r>${run(p)}</w:r></w:p>`).join('') : '',
    // real numbering, so steps that are added or taken out in Word are numbered anew by themselves
    ...d.steps.map((s, i) => paras(s.text.trim() || ' ', 'Step') + picture(s, i)),
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr>'
  ].join('')
  const style = (id: string, name: string, p: string, r: string, based = 'Normal'): string =>
    `<w:style w:type="paragraph" ${id === 'Normal' ? 'w:default="1" ' : id === 'Title' ? '' : 'w:customStyle="1" '}w:styleId="${id}"><w:name w:val="${name}"/>${id === 'Normal' ? '' : `<w:basedOn w:val="${based}"/>`}<w:qFormat/><w:pPr>${p}</w:pPr><w:rPr>${r}</w:rPr></w:style>`
  const styles =
    `${HEAD}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:lang w:val="en-GB"/></w:rPr></w:rPrDefault></w:docDefaults>` +
    style('Normal', 'Normal', '<w:spacing w:after="120" w:line="269" w:lineRule="auto"/>', '') +
    style('Title', 'Title', '<w:spacing w:after="160"/>', '<w:b/><w:sz w:val="44"/>') +
    style('Step', 'Step', '<w:keepNext/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr><w:spacing w:before="240" w:after="100"/><w:ind w:left="567" w:hanging="567"/>', '<w:sz w:val="25"/>') +
    style('StepMore', 'Step text', '<w:keepNext/><w:spacing w:after="100"/><w:ind w:left="567"/>', '<w:sz w:val="25"/>') +
    style('StepPicture', 'Step picture', '<w:spacing w:after="200" w:line="240" w:lineRule="auto"/>', '') +
    '</w:styles>'
  const numbering = `${HEAD}<w:numbering ${NS}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:pStyle w:val="Step"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="567" w:hanging="567"/></w:pPr><w:rPr><w:b/><w:color w:val="E23B3B"/></w:rPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`
  const rel = (id: string, type: string, target: string): string => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/${type}" Target="${target}"/>`
  const rels = (inside: string): string => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${inside}</Relationships>`
  const DOC = 'officeDocument/2006/relationships'
  const WORD = 'application/vnd.openxmlformats-officedocument.wordprocessingml'
  const file = (name: string, text: string): Entry => ({ name, data: Buffer.from(text, 'utf8') })
  return zip([
    file('[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="${WORD}.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${WORD}.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="${WORD}.numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`),
    file('_rels/.rels', rels(rel('rId1', `${DOC}/officeDocument`, 'word/document.xml') + rel('rId2', 'package/2006/relationships/metadata/core-properties', 'docProps/core.xml'))),
    file('docProps/core.xml', `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xml(d.title)}</dc:title></cp:coreProperties>`),
    file('word/document.xml', `${HEAD}<w:document ${NS}><w:body>${body}</w:body></w:document>`),
    file('word/styles.xml', styles),
    file('word/numbering.xml', numbering),
    file('word/_rels/document.xml.rels', rels(rel('rIdStyles', `${DOC}/styles`, 'styles.xml') + rel('rIdNumbers', `${DOC}/numbering`, 'numbering.xml') + d.steps.map((_, i) => rel(`rIdPic${i + 1}`, `${DOC}/image`, `media/step${i + 1}.jpg`)).join(''))),
    ...d.steps.map((s, i) => ({ name: `word/media/step${i + 1}.jpg`, data: s.jpeg }))
  ])
}
