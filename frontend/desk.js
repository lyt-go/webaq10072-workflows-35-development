import { readTemplateFile } from '/src/bulletin/template.ts'
import {
  readDraft, saveDraft, clearDraft, listPublished, latestPublished,
  composeDraftHtml, publishBulletin, openRevisionDraft, findPublished,
} from '/src/bulletin/store.ts'
import { renderBulletin } from '/src/bulletin/sanitize.ts'
import { buildGuidance, guidanceAvailable } from '/src/bulletin/guidance.ts'
import { readLedger, dispatchBulletinGuidance, listBulletinReturns } from '/src/handover/ledger.ts'

const $ = selector => document.querySelector(selector)

const els = {
  file: $('#template-file'),
  templateInfo: $('#template-info'),
  entriesBox: $('#entries-box'),
  entriesList: $('#entries-list'),
  fields: $('#fields-box'),
  title: $('#bulletin-title'),
  draftArea: $('#draft'),
  draftPreview: $('#draft-preview'),
  saveDraft: $('#save-draft'),
  publish: $('#publish'),
  abandon: $('#abandon-template'),
  newDraft: $('#new-draft'),
  published: $('#published'),
  publishedMeta: $('#published-meta'),
  dispatchBox: $('#dispatch-box'),
  dispatchList: $('#dispatch-list'),
  returnsBox: $('#returns-box'),
  returnsList: $('#returns-list'),
  status: $('#editor-status'),
}

let draft = readDraft()
let noticeTimer

function setStatus(text, isError = false) {
  els.status.textContent = text
  els.status.className = isError ? 'error-text' : 'ok-text'
  clearTimeout(noticeTimer)
  if (text) noticeTimer = setTimeout(() => { els.status.textContent = '' }, 4000)
}

function syncDraft(patch) {
  draft = saveDraft(patch)
  renderEditor()
}

// ---------- 样张导入 ----------

async function onImportFile(event) {
  const file = event.target.files?.[0]
  if (!file) return
  try {
    const template = await readTemplateFile(file)
    const fresh = readDraft()
    draft = saveDraft({
      bulletinId: fresh.bulletinId,
      template,
      fields: Object.fromEntries(template.placeholders.map(name => [name, fresh.fields[name] ?? ''])),
      adoptedShifts: [],
      entranceOverrides: {},
      customHtml: '',
      status: '填写中',
      revision: null,
    })
    setStatus(`已导入样张 ${template.fileName}`)
    renderEditor()
  } catch (cause) {
    setStatus(cause instanceof Error ? cause.message : '样张导入失败', true)
  } finally {
    event.target.value = ''
  }
}

function renderTemplateSection() {
  if (!draft.template) {
    els.templateInfo.textContent = '尚未导入样张：可先手工编写，或选择本地 HTML 样张。'
    els.entriesBox.hidden = true
    els.fields.innerHTML = ''
    return
  }
  const tpl = draft.template
  els.templateInfo.textContent = `当前样张：${tpl.fileName}`
    + (tpl.entries.length ? `；样张表格含 ${tpl.entries.length} 个班次入口（表格结构不会进入成品）。` : '；未检测到班次表格。')

  els.fields.innerHTML = ''
  for (const name of tpl.placeholders) {
    const label = document.createElement('label')
    label.textContent = `填写${name} `
    const input = document.createElement('input')
    input.value = draft.fields[name] ?? ''
    input.maxLength = 120
    input.dataset.placeholder = name
    input.addEventListener('input', () => {
      draft = saveDraft({ fields: { ...draft.fields, [name]: input.value } })
      renderDraftPreview()
    })
    label.append(input)
    els.fields.append(label)
  }

  if (!tpl.entries.length) {
    els.entriesBox.hidden = true
    return
  }
  els.entriesBox.hidden = false
  els.entriesList.innerHTML = ''
  for (const entry of tpl.entries) {
    const label = document.createElement('label')
    label.className = 'entry-pick'
    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    checkbox.value = entry.shift
    checkbox.checked = draft.adoptedShifts.includes(entry.shift)
    checkbox.addEventListener('change', () => {
      const next = new Set(draft.adoptedShifts)
      if (checkbox.checked) next.add(entry.shift)
      else next.delete(entry.shift)
      syncDraft({ adoptedShifts: [...next] })
    })
    label.append(checkbox, `${entry.shift}：${entry.entrance}（整理为段落发布）`)
    els.entriesList.append(label)

    const override = document.createElement('label')
    override.className = 'entry-pick'
    override.append(`改写${entry.shift}入口（留空沿用样张）`)
    const overrideInput = document.createElement('input')
    overrideInput.value = draft.entranceOverrides[entry.shift] ?? ''
    overrideInput.placeholder = entry.entrance
    overrideInput.maxLength = 60
    overrideInput.addEventListener('input', () => {
      draft = saveDraft({ entranceOverrides: { ...draft.entranceOverrides, [entry.shift]: overrideInput.value } })
      renderDraftPreview()
    })
    override.append(overrideInput)
    els.entriesList.append(override)
  }
}

function renderDraftPreview() {
  const html = composeDraftHtml(draft)
  renderBulletin(els.draftPreview, html)
  // 有手工正文时以手工正文为准，否则用样张合成结果回填；保证重开后编辑器不空白。
  els.draftArea.value = draft.customHtml || html
}

// ---------- 发布 ----------

function onPublish() {
  try {
    const custom = els.draftArea.value.trim()
    const version = publishBulletin({
      title: els.title.value,
      template: draft.template,
      fields: draft.fields,
      adoptedShifts: draft.adoptedShifts,
      entranceOverrides: draft.entranceOverrides,
      customHtml: custom,
    }, draft.revision ?? undefined)
    draft = readDraft()
    setStatus(`第 ${version.version} 版已正式保存并发布`)
    renderEditor()
  } catch (cause) {
    setStatus(cause instanceof Error ? cause.message : '发布失败', true)
  }
}

function onSaveDraftManual() {
  draft = saveDraft({ customHtml: els.draftArea.value })
  setStatus('草稿已保存，重开页面仍可继续填写')
}

function onEditorInput() {
  // 随填随存：中途重开页面仍能继续填写，公开区不受影响。
  draft = saveDraft({ customHtml: els.draftArea.value })
  renderBulletin(els.draftPreview, els.draftArea.value)
}

function onAbandonTemplate() {
  // 先保留旧通知，等修正版样张再发布：未采用的样张不会送交任何指引。
  syncDraft({ template: null, fields: {}, adoptedShifts: [], entranceOverrides: {}, customHtml: '', status: '填写中', revision: null })
  els.draftArea.value = ''
  setStatus('已移除此样张，公开区仍显示上一份正式通知')
}

function onNewDraft() {
  clearDraft()
  draft = readDraft()
  setStatus('已开始一份新草稿')
  renderEditor()
}

// ---------- 送交班次指引 ----------

function renderDispatchSection() {
  const version = latestPublished()
  if (!version || !version.entries.length) {
    els.dispatchBox.hidden = true
    return
  }
  els.dispatchBox.hidden = false
  els.dispatchList.innerHTML = ''
  for (const shift of guidanceAvailable(version)) {
    const payload = buildGuidance(version, shift)
    if (!payload) continue
    const row = document.createElement('div')
    row.className = 'dispatch-row'
    const text = document.createElement('span')
    text.textContent = `${shift}：${payload.body.replaceAll('\n', '；')}`
    const button = document.createElement('button')
    button.className = 'btn'
    button.type = 'button'
    button.textContent = `送交${shift}入口指引`
    button.addEventListener('click', () => {
      try {
        dispatchBulletinGuidance(payload)
        setStatus(`已向${shift}送交入口指引`)
        renderReturns()
      } catch (cause) {
        setStatus(cause instanceof Error ? cause.message : '送交失败', true)
      }
    })
    row.append(text, button)
    els.dispatchList.append(row)
  }
}

// ---------- 退回与修订 ----------

function renderReturns() {
  const returns = listBulletinReturns(readLedger())
  if (!returns.length) {
    els.returnsBox.hidden = true
    return
  }
  els.returnsBox.hidden = false
  els.returnsList.innerHTML = ''
  for (const item of returns) {
    const g = item.guidance
    const origin = findPublished(g.bulletinId, g.version)
    const row = document.createElement('div')
    row.className = 'return-row handover-card'
    const detail = document.createElement('p')
    detail.textContent = `${g.shift}退回 · 第 ${g.version} 版 · 退回说明：${g.returnReason}`
    row.append(detail)
    if (origin) {
      const button = document.createElement('button')
      button.className = 'btn primary'
      button.type = 'button'
      button.textContent = '打开原样张待修订稿'
      button.addEventListener('click', () => {
        draft = openRevisionDraft({
          bulletinId: g.bulletinId,
          version: g.version,
          handoverId: item.handoverId,
          shift: g.shift,
          reason: g.returnReason ?? '',
        })
        setStatus('已载入原样张与原填写，可按退回说明修订')
        renderEditor()
        window.scrollTo({ top: 0, behavior: 'smooth' })
      })
      row.append(button)
    } else {
      const warn = document.createElement('p')
      warn.className = 'error-text'
      warn.textContent = '未找到本次发布所用的原样张'
      row.append(warn)
    }
    els.returnsList.append(row)
  }
}

// ---------- 公开区 ----------

function renderPublished() {
  const version = latestPublished()
  if (!version) {
    els.publishedMeta.textContent = '尚无正式发布的简报。'
    els.published.replaceChildren()
    return
  }
  els.publishedMeta.textContent = `当前公开版本：第 ${version.version} 版 · ${new Date(version.publishedAt).toLocaleString()}`
  renderBulletin(els.published, version.html)
}

function renderEditor() {
  els.title.value = draft.title
  renderTemplateSection()
  renderDraftPreview()
  if (draft.status === '待修订' && draft.revision) {
    els.templateInfo.textContent = `待修订稿（源自第 ${draft.revision.version} 版）：${draft.revision.shift}退回说明「${draft.revision.reason}」`
      + (draft.template ? `；样张 ${draft.template.fileName} 已载入。` : '')
  }
  renderPublished()
  renderDispatchSection()
  renderReturns()
}

// ---------- 事件绑定 ----------

els.file.addEventListener('change', onImportFile)
els.title.addEventListener('input', () => syncDraft({ title: els.title.value }))
els.draftArea.addEventListener('input', onEditorInput)
els.saveDraft.addEventListener('click', onSaveDraftManual)
els.publish.addEventListener('click', onPublish)
els.abandon.addEventListener('click', onAbandonTemplate)
els.newDraft.addEventListener('click', onNewDraft)
window.addEventListener('storage', renderEditor)

renderEditor()
