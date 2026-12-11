// 现场简报编辑台本地状态：草稿（含原样张）、正式发布版本。
// 草稿随填随存，中途重开仍能继续填写；公开区只显示正式保存过的版本。

import { applyEntranceOverrides, fillPlaceholders, parseTemplateHtml, stripTables, type ParsedTemplate, type ShiftEntry, type ShiftName } from './template'
import { sanitizeBulletinHtml } from './sanitize'

const DRAFT_KEY = 'field-bulletin:draft:v1'
const PUBLISHED_KEY = 'field-bulletin:published:v1'
// 旧版本把草稿和成品混存在同一个键，首次读取时迁移为“已发布的旧通知”。
const LEGACY_KEY = 'field-bulletin'

export type DraftStatus = '填写中' | '待修订'
export type RevisionSource = {
  bulletinId: string
  version: number
  handoverId: string
  shift: ShiftName
  reason: string
}

export type BulletinDraft = {
  /** 正在编写的简报标识；发布后产生正式版本，修订时沿用同一简报。 */
  bulletinId: string
  title: string
  /** 导入的本地样张原文与解析结果。 */
  template: ParsedTemplate | null
  /** 值班员填写的占位值，例如 { 集合地点: '西侧大厅' }。 */
  fields: Record<string, string>
  /** 选择整理进成品的班次；空数组表示暂不采用样张里的表格入口。 */
  adoptedShifts: ShiftName[]
  /** 修订时值班员改写的入口，例如晚班由南门改为西门。 */
  entranceOverrides: Partial<Record<ShiftName, string>>
  /** 编辑台里手工调整过的正文（净化前的草稿 HTML）；为空时由样张生成。 */
  customHtml: string
  status: DraftStatus
  updatedAt: string
  /** 待修订稿关联的退回信息。 */
  revision: RevisionSource | null
}

export type PublishedVersion = {
  bulletinId: string
  version: number
  /** 正式发布后的净化成品 HTML。 */
  html: string
  /** 本次发布采用的班次入口，用于分班次送交指引。 */
  entries: ShiftEntry[]
  assemblyPoint: string
  title: string
  publishedAt: string
  /** 本次发布所用样张的原文，供退回后继续修订草稿。 */
  templateHtml: string
  templateName: string
  fields: Record<string, string>
  adoptedShifts: ShiftName[]
  /** 本次发布生效的入口覆盖值，供下次修订继续沿用。 */
  entranceOverrides: Partial<Record<ShiftName, string>>
}

const now = () => new Date().toISOString()
const uuid = () => globalThis.crypto?.randomUUID?.() ?? `bulletin-${Date.now()}-${Math.random().toString(36).slice(2)}`

function readJson<T>(key: string): T | null {
  const raw = localStorage.getItem(key)
  if (!raw) return null
  try {
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

function writeJson(key: string, value: unknown) {
  localStorage.setItem(key, JSON.stringify(value))
}

// 旧版本把草稿和成品混存在同一个键；任意读取点先把它迁移为正式发布的旧通知。
function migrateLegacy(): void {
  if (localStorage.getItem(PUBLISHED_KEY)) return
  const legacy = localStorage.getItem(LEGACY_KEY)
  if (!legacy || !legacy.trim()) return
  const migrated: PublishedVersion[] = [{
    bulletinId: 'legacy-bulletin',
    version: 1,
    html: sanitizeBulletinHtml(legacy),
    entries: [],
    assemblyPoint: '',
    title: '现场简报',
    publishedAt: now(),
    templateHtml: '',
    templateName: '旧版通知',
    fields: {},
    adoptedShifts: [],
    entranceOverrides: {},
  }]
  writeJson(PUBLISHED_KEY, migrated)
}

export function emptyDraft(): BulletinDraft {
  return {
    bulletinId: uuid(),
    title: '现场简报',
    template: null,
    fields: {},
    adoptedShifts: [],
    entranceOverrides: {},
    customHtml: '',
    status: '填写中',
    updatedAt: now(),
    revision: null,
  }
}

export function readDraft(): BulletinDraft {
  const stored = readJson<BulletinDraft>(DRAFT_KEY)
  if (stored) return stored
  return emptyDraft()
}

export function saveDraft(patch: Partial<BulletinDraft>): BulletinDraft {
  const current = readDraft()
  const next: BulletinDraft = {
    ...current,
    ...patch,
    // 修订信息只能通过专门的退回入口写入。
    revision: patch.revision !== undefined ? patch.revision : current.revision,
    updatedAt: now(),
  }
  writeJson(DRAFT_KEY, next)
  return next
}

export function clearDraft(): void {
  localStorage.removeItem(DRAFT_KEY)
}

export function listPublished(): PublishedVersion[] {
  migrateLegacy()
  const versions = readJson<PublishedVersion[]>(PUBLISHED_KEY)
  return Array.isArray(versions) ? versions : []
}

export function latestPublished(): PublishedVersion | null {
  const versions = listPublished()
  return versions.length ? versions[versions.length - 1] : null
}

export function findPublished(bulletinId: string, version: number): PublishedVersion | null {
  return listPublished().find(item => item.bulletinId === bulletinId && item.version === version) ?? null
}

function nextVersionNumber(bulletinId: string): number {
  const same = listPublished().filter(item => item.bulletinId === bulletinId)
  return same.reduce((max, item) => Math.max(max, item.version), 0) + 1
}

// 应用入口覆盖后、且只保留本次采用班次的入口段落。
function effectiveEntries(template: ParsedTemplate, adoptedShifts: ShiftName[], overrides: Partial<Record<ShiftName, string>>): ShiftEntry[] {
  return applyEntranceOverrides(template.entries, overrides).filter(entry => adoptedShifts.includes(entry.shift))
}

// 依据样张与填写值生成候选成品（仍需在正式保存时再过一次净化）。
export function composeDraftHtml(draft: BulletinDraft): string {
  if (draft.customHtml.trim()) return draft.customHtml
  if (!draft.template) return ''
  const filled = fillPlaceholders(stripTables(draft.template.sourceHtml), draft.fields)
  const entryHtml = effectiveEntries(draft.template, draft.adoptedShifts, draft.entranceOverrides)
    .map(entry => entry.paragraphHtml)
    .join('')
  return `${filled}${entryHtml}`
}

export type PublishInput = {
  title: string
  template: ParsedTemplate | null
  fields: Record<string, string>
  adoptedShifts: ShiftName[]
  entranceOverrides: Partial<Record<ShiftName, string>>
  customHtml: string
}

// 正式保存：写入新的已发布版本；发布前公开区始终停留在上一版。
export function publishBulletin(input: PublishInput, revision?: RevisionSource): PublishedVersion {
  const entries = input.template
    ? effectiveEntries(input.template, input.adoptedShifts, input.entranceOverrides)
    : []
  const candidate = input.customHtml.trim()
    || (input.template
      ? `${fillPlaceholders(stripTables(input.template.sourceHtml), input.fields)}${entries.map(entry => entry.paragraphHtml).join('')}`
      : '')
  const html = sanitizeBulletinHtml(candidate)
  if (!html.trim()) throw new Error('没有可发布的简报正文')

  const draft = readDraft()
  const bulletinId = revision?.bulletinId ?? draft.bulletinId
  const version = nextVersionNumber(bulletinId)
  const versionRecord: PublishedVersion = {
    bulletinId,
    version,
    html,
    entries,
    assemblyPoint: input.fields['集合地点'] ?? '',
    title: input.title.trim() || '现场简报',
    publishedAt: now(),
    templateHtml: input.template?.sourceHtml ?? '',
    templateName: input.template?.fileName ?? '',
    fields: { ...input.fields },
    adoptedShifts: [...input.adoptedShifts],
    entranceOverrides: { ...input.entranceOverrides },
  }
  writeJson(PUBLISHED_KEY, [...listPublished(), versionRecord])
  clearDraft()
  return versionRecord
}

// 从退回记录打开原样张的待修订稿：恢复原来的填写，并带上退回说明。
export function openRevisionDraft(source: RevisionSource): BulletinDraft {
  const origin = findPublished(source.bulletinId, source.version)
  if (!origin) throw new Error('没有找到本次发布所用的原样张')
  const template = origin.templateHtml
    ? parseTemplateHtml(origin.templateName || '原样张.html', origin.templateHtml)
    : null
  const draft: BulletinDraft = {
    bulletinId: origin.bulletinId,
    title: origin.title,
    template,
    fields: { ...origin.fields },
    adoptedShifts: [...origin.adoptedShifts],
    entranceOverrides: { ...origin.entranceOverrides },
    customHtml: '',
    status: '待修订',
    updatedAt: now(),
    revision: source,
  }
  writeJson(DRAFT_KEY, draft)
  return draft
}
