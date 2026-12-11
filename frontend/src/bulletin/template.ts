// 现场简报样张导入：读取本地 HTML 样张，解析其中的占位与“轮次/入口”表格。
// 表格结构本身不进入成品，只把每一行整理成可当班发布的明确段落。

import { plainText, sanitizeBulletinHtml } from './sanitize'

export type ShiftName = '早班' | '晚班'
export const SHIFT_NAMES: ShiftName[] = ['早班', '晚班']

export type ShiftEntry = {
  shift: ShiftName
  entrance: string
  /** 由表格行整理成的段落，已通过成品净化（表格标签不会保留）。 */
  paragraphHtml: string
}

export type ParsedTemplate = {
  fileName: string
  /** 样张原文，原样保存以便退回后继续修订。 */
  sourceHtml: string
  /** 从样张表格中整理出的班次入口段落。 */
  entries: ShiftEntry[]
  /** 样张里检测到的可填写占位名称，例如“集合地点”。 */
  placeholders: string[]
}

const SHIFT_TOKENS: ReadonlySet<string> = new Set(SHIFT_NAMES)
const ENTRANCE_HEADER = /入口|大门|门$/
const ROUND_HEADER = /轮次|班次|班组/
// 常见的 {{占位}}、__占位__、【占位】写法。
const PLACEHOLDER_PATTERN = /(?:\{\{\s*([^{}]+?)\s*\}\}|__([一-龥\w]+?)__|【([^【】]+?)】)/g

function isShift(value: string): value is ShiftName {
  return SHIFT_TOKENS.has(value)
}

function cellText(cell: Element): string {
  return (cell.textContent ?? '').replace(/\s+/g, ' ').trim()
}

// 从一张表格里识别“轮次 / 入口”两列，并按行整理班次段落。
function entriesFromTable(table: HTMLTableElement): ShiftEntry[] {
  const rows = Array.from(table.querySelectorAll('tr'))
  if (!rows.length) return []
  const headerCells = Array.from(rows[0].querySelectorAll('th,td')).map(cellText)
  const roundIndex = headerCells.findIndex(cell => ROUND_HEADER.test(cell))
  const entranceIndex = headerCells.findIndex(cell => ENTRANCE_HEADER.test(cell))
  if (roundIndex < 0 || entranceIndex < 0) return []

  const entries: ShiftEntry[] = []
  for (const row of rows.slice(1)) {
    const cells = Array.from(row.querySelectorAll('td,th')).map(cellText)
    const shift = cells[roundIndex]
    const entrance = cells[entranceIndex]
    if (!isShift(shift) || !entrance) continue
    // 表格不进入成品：该行先转成一句话，再走同一套净化白名单。
    const paragraphHtml = sanitizeBulletinHtml(`<p>${shift}入口：${entrance}</p>`)
    entries.push({ shift, entrance, paragraphHtml })
  }
  return entries
}

export function parseTemplateHtml(fileName: string, sourceHtml: string): ParsedTemplate {
  const doc = new DOMParser().parseFromString(sourceHtml, 'text/html')

  const entries: ShiftEntry[] = []
  for (const table of Array.from(doc.querySelectorAll('table'))) {
    for (const entry of entriesFromTable(table)) {
      if (!entries.some(item => item.shift === entry.shift)) entries.push(entry)
    }
  }

  const placeholders: string[] = []
  let match: RegExpExecArray | null
  PLACEHOLDER_PATTERN.lastIndex = 0
  while ((match = PLACEHOLDER_PATTERN.exec(sourceHtml)) !== null) {
    const name = (match[1] ?? match[2] ?? match[3] ?? '').trim()
    if (name && !placeholders.includes(name)) placeholders.push(name)
  }

  return { fileName, sourceHtml, entries, placeholders }
}

export async function readTemplateFile(file: File): Promise<ParsedTemplate> {
  if (file.size > 1024 * 1024) throw new Error('样张文件不能超过 1 MiB')
  let sourceHtml: string
  try {
    sourceHtml = await file.text()
  } catch {
    throw new Error('样张文件无法读取')
  }
  if (!sourceHtml.trim()) throw new Error('样张文件内容为空')
  return parseTemplateHtml(file.name, sourceHtml)
}

// 把样张中的表格结构整体剔除：表格行已经整理成独立的入口段落，
// 表格本身（含表头文字）不允许进入成品。
export function stripTables(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  doc.querySelectorAll('table').forEach(table => table.remove())
  return doc.body.innerHTML
}

// 把占位（如 {{集合地点}}、【集合地点】）替换为值班员填写的值。
export function fillPlaceholders(html: string, values: Record<string, string>): string {
  return html.replace(PLACEHOLDER_PATTERN, (whole, brace: string | undefined, under: string | undefined, bracket: string | undefined) => {
    const name = (brace ?? under ?? bracket ?? '').trim()
    return Object.prototype.hasOwnProperty.call(values, name) && values[name] ? values[name] : whole
  })
}

// 一份样张是否还包含班次表格：混写两个班次入口时需要值班员先整理。
export function templateHasMixedEntries(template: ParsedTemplate): boolean {
  return template.entries.length > 1
}

// 把指定班次整理成各自明确的段落（表格结构不保留）。
export function entryParagraphs(entries: ShiftEntry[], shifts: ShiftName[]): string {
  return entries
    .filter(entry => shifts.includes(entry.shift))
    .map(entry => entry.paragraphHtml)
    .join('')
}

// 单个班次入口对应的成品段落；修订改写入口时重新生成。
export function entryParagraph(shift: ShiftName, entrance: string): string {
  return sanitizeBulletinHtml(`<p>${shift}入口：${entrance}</p>`)
}

// 应用入口覆盖值，返回修订后的班次入口列表。
export function applyEntranceOverrides(entries: ShiftEntry[], overrides: Partial<Record<ShiftName, string>>): ShiftEntry[] {
  return entries.map(entry => {
    const replacement = overrides[entry.shift]?.trim()
    if (!replacement || replacement === entry.entrance) return entry
    return { shift: entry.shift, entrance: replacement, paragraphHtml: entryParagraph(entry.shift, replacement) }
  })
}

export function entranceOf(entries: ShiftEntry[], shift: ShiftName): string {
  return entries.find(entry => entry.shift === shift)?.entrance ?? ''
}

export function describeTemplate(template: ParsedTemplate): string {
  const entrances = template.entries.map(entry => `${entry.shift}${entry.entrance}`).join('、')
  return [template.fileName, entrances && `含班次入口（${entrances}）`].filter(Boolean).join(' · ')
}

export function describePlain(html: string): string {
  return plainText(html)
}
