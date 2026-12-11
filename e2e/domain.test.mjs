import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

import { sanitizeBulletinHtml, renderBulletin } from '/src/bulletin/sanitize.ts'
import { parseTemplateHtml, readTemplateFile, stripTables, fillPlaceholders, applyEntranceOverrides } from '/src/bulletin/template.ts'
import {
  readDraft, saveDraft, clearDraft, listPublished, latestPublished,
  composeDraftHtml, publishBulletin, openRevisionDraft, emptyDraft,
} from '/src/bulletin/store.ts'
import { buildGuidance } from '/src/bulletin/guidance.ts'
import {
  readLedger, dispatchBulletinGuidance, receiveHandover,
  resolveHandover, listBulletinReturns, handoverTitle,
} from '/src/handover/ledger.ts'

const MIXED_TABLE_HTML = `<!doctype html><html><body>
<h1>南门轮值简报</h1>
<p>集合地点：{{集合地点}}</p>
<table>
  <tr><th>轮次</th><th>入口</th></tr>
  <tr><td>早班</td><td>东门</td></tr>
  <tr><td>晚班</td><td>南门</td></tr>
</table>
</body></html>`

const PLAIN_TEMPLATE = `<p>北岭步道开放，集合地点【集合地点】</p><p>请<strong>准时</strong>到场，有疑问<em>联系值班台</em>。<br>注意脚下。</p>`

function reset() {
  localStorage.clear()
}

beforeEach(reset)

test('净化：只保留段落、加粗、换行和强调，剔除 span、title 属性与表格结构', () => {
  const dirty = `<p title="提示">第一段 <span>普通span文字</span> <strong>加粗</strong> <em>强调</em><br>换行</p>
<table><tr><th>轮次</th><th>入口</th></tr><tr><td>早班</td><td>东门</td></tr><tr><td>晚班</td><td>南门</td></tr></table>
<script>alert(1)</script><img src=x onerror=alert(1)>`
  const html = sanitizeBulletinHtml(dirty)
  assert.ok(html.includes('<strong>加粗</strong>'))
  assert.ok(html.includes('<em>强调</em>'))
  assert.ok(html.includes('<br>'))
  assert.ok(!/<span|<\/span|<table|<\/table|<tr|<td|<th|<script|<img|title=|onerror/i.test(html), `未净化干净: ${html}`)
  assert.ok(!html.includes('alert(1)'))
  // 表格两行不得粘连成“轮次入口早班东门晚班南门”，应在不同段落里断开。
  const glued = sanitizeBulletinHtml('<table><tr><td>轮次</td><td>入口</td></tr><tr><td>早班</td><td>东门</td></tr><tr><td>晚班</td><td>南门</td></tr></table>')
  assert.ok(!glued.includes('轮次入口早班东门'))
  assert.ok(glued.split('<p>').length >= 3)
})

test('净化：渲染到容器时不引入任何非白名单节点', () => {
  const article = document.createElement('article')
  renderBulletin(article, '<p title="x">a<span>b</span><strong>c</strong></p><table><tr><td>d</td></tr></table>')
  const offenders = article.querySelectorAll('*:not(p):not(strong):not(em):not(br)')
  assert.equal(offenders.length, 0)
})

test('样张解析：识别占位与“轮次/入口”表格并整理成班次段落', () => {
  const parsed = parseTemplateHtml('sample.html', MIXED_TABLE_HTML)
  assert.deepEqual(parsed.placeholders, ['集合地点'])
  assert.equal(parsed.entries.length, 2)
  assert.deepEqual(parsed.entries.map(e => [e.shift, e.entrance]), [['早班', '东门'], ['晚班', '南门']])
  for (const entry of parsed.entries) {
    assert.ok(!/<table|<tr|<td/.test(entry.paragraphHtml))
    assert.ok(entry.paragraphHtml.includes(entry.shift) && entry.paragraphHtml.includes(entry.entrance))
  }
  const stripped = stripTables(MIXED_TABLE_HTML)
  assert.ok(!stripped.includes('<table'))
  assert.ok(stripped.includes('{{集合地点}}'))
  assert.equal(fillPlaceholders('集合地点：{{集合地点}}', { 集合地点: '西侧大厅' }), '集合地点：西侧大厅')
})

test('readTemplateFile：拒绝空文件和超大文件', async () => {
  await assert.rejects(readTemplateFile(new File([], 'empty.html')), /内容为空/)
  await assert.rejects(readTemplateFile(new File(['x'.repeat(1024 * 1024 + 1)], 'big.html')), /1 MiB/)
  const parsed = await readTemplateFile(new File([MIXED_TABLE_HTML], 't.html', { type: 'text/html' }))
  assert.equal(parsed.fileName, 't.html')
})

test('入口覆盖：修订时把晚班南门改成西门，段落与入口同步更新', () => {
  const parsed = parseTemplateHtml('sample.html', MIXED_TABLE_HTML)
  const updated = applyEntranceOverrides(parsed.entries, { 晚班: '西门' })
  const late = updated.find(e => e.shift === '晚班')
  assert.equal(late.entrance, '西门')
  assert.ok(late.paragraphHtml.includes('西门'))
  const early = updated.find(e => e.shift === '早班')
  assert.equal(early.entrance, '东门')
})

test('完整流程：导入样张、填写集合地点、中途重开继续、发布前公开区仍是旧西门通知', () => {
  // 模拟旧版本遗留的“旧西门通知”。
  localStorage.setItem('field-bulletin', '<p>西门通知（旧）</p>')
  const before = latestPublished()
  assert.ok(before && before.html.includes('西门通知（旧）'))

  const draft0 = emptyDraft()
  const parsed = parseTemplateHtml('南门轮值.html', MIXED_TABLE_HTML)
  saveDraft({ bulletinId: draft0.bulletinId, template: parsed, fields: { 集合地点: '西侧大厅' }, adoptedShifts: ['早班', '晚班'], entranceOverrides: {} })

  // 模拟重开浏览器：草稿仍在，填写值保留。
  const reopened = readDraft()
  assert.equal(reopened.fields['集合地点'], '西侧大厅')
  assert.deepEqual(reopened.adoptedShifts, ['早班', '晚班'])

  const candidate = composeDraftHtml(reopened)
  assert.ok(candidate.includes('西侧大厅'))
  assert.ok(candidate.includes('早班入口：东门') && candidate.includes('晚班入口：南门'))
  assert.ok(!candidate.includes('<table'))

  // 正式保存前公开区仍是旧通知。
  assert.equal(latestPublished().html, before.html)

  const version = publishBulletin({
    title: '南门轮值简报',
    template: reopened.template,
    fields: reopened.fields,
    adoptedShifts: reopened.adoptedShifts,
    entranceOverrides: {},
    customHtml: '',
  })
  assert.equal(version.version, 1)
  assert.equal(version.assemblyPoint, '西侧大厅')
  const publicHtml = latestPublished().html
  assert.ok(publicHtml.includes('西侧大厅'))
  assert.ok(publicHtml.includes('东门') && publicHtml.includes('南门'))
  assert.ok(!/<table|span|title=/.test(publicHtml))
  // 发布后草稿已清空，重开是新草稿。
  assert.equal(readDraft().template, null)
})

test('保留旧通知：不采用样张时不产生新发布、也无法送交指引', () => {
  localStorage.setItem('field-bulletin', '<p>旧西门通知</p>')
  const parsed = parseTemplateHtml('mixed.html', MIXED_TABLE_HTML)
  const d = emptyDraft()
  saveDraft({ bulletinId: d.bulletinId, template: parsed, fields: {}, adoptedShifts: [], entranceOverrides: {} })
  // 未勾选任何班次 → 不发布，直接放弃样张。
  saveDraft({ template: null, fields: {}, adoptedShifts: [], entranceOverrides: {}, customHtml: '', revision: null })
  assert.ok(latestPublished().html.includes('旧西门通知'))
  assert.equal(latestPublished().entries.length, 0)
})

test('分班次指引：早班只收东门、晚班只收南门，且带共同集合地点', () => {
  const parsed = parseTemplateHtml('sample.html', MIXED_TABLE_HTML)
  const version = publishBulletin({
    title: '南门轮值简报', template: parsed, fields: { 集合地点: '西侧大厅' },
    adoptedShifts: ['早班', '晚班'], entranceOverrides: {}, customHtml: '',
  })
  const early = buildGuidance(version, '早班')
  const late = buildGuidance(version, '晚班')
  assert.ok(early.body.includes('轮次：早班') && early.body.includes('入口：东门') && early.body.includes('集合地点：西侧大厅'))
  assert.ok(!early.body.includes('南门') && !early.body.includes('晚班'))
  assert.ok(late.body.includes('轮次：晚班') && late.body.includes('入口：南门') && late.body.includes('集合地点：西侧大厅'))
  assert.ok(!late.body.includes('东门') && !late.body.includes('早班'))

  const earlyId = dispatchBulletinGuidance(early)
  const lateId = dispatchBulletinGuidance(late)
  const ledger = readLedger()
  assert.equal(ledger.handovers.length, 2)
  assert.notEqual(earlyId, lateId)
  // 每个班次只能看到送给自己的指引。
  assert.deepEqual(ledger.handovers.map(h => h.desk), ['早班', '晚班'])
})

test('接班办理：早班办结、晚班退回并写明原因；退回指引关联本次发布原样张', () => {
  const parsed = parseTemplateHtml('sample.html', MIXED_TABLE_HTML)
  const version = publishBulletin({
    title: '南门轮值简报', template: parsed, fields: { 集合地点: '西侧大厅' },
    adoptedShifts: ['早班', '晚班'], entranceOverrides: {}, customHtml: '',
  })
  const earlyId = dispatchBulletinGuidance(buildGuidance(version, '早班'))
  const lateId = dispatchBulletinGuidance(buildGuidance(version, '晚班'))

  receiveHandover(earlyId)
  resolveHandover(earlyId, '已办结', '已按东门指引接班')
  receiveHandover(lateId)
  resolveHandover(lateId, '已退回', '南门当班检修，改西门')

  const ledger = readLedger()
  const earlyH = ledger.handovers.find(h => h.id === earlyId)
  const lateH = ledger.handovers.find(h => h.id === lateId)
  assert.equal(earlyH.state, '已办结')
  assert.equal(lateH.state, '已退回')
  assert.equal(lateH.guidance.returnReason, '南门当班检修，改西门')
  // 实收正文只含本班次内容，不是整份简报。
  assert.ok(earlyH.receipt.body.includes('东门') && !earlyH.receipt.body.includes('南门'))
  assert.ok(lateH.receipt.body.includes('南门') && !lateH.receipt.body.includes('东门'))
  assert.equal(handoverTitle(ledger, lateH), '南门轮值简报')

  const returns = listBulletinReturns(readLedger())
  assert.equal(returns.length, 1)
  assert.equal(returns[0].guidance.shift, '晚班')

  // 从退回打开原样张待修订稿：原填写与退回说明都在。
  const revisionDraft = openRevisionDraft({
    bulletinId: version.bulletinId, version: version.version,
    handoverId: lateId, shift: '晚班', reason: '南门当班检修，改西门',
  })
  assert.equal(revisionDraft.status, '待修订')
  assert.equal(revisionDraft.fields['集合地点'], '西侧大厅')
  assert.equal(revisionDraft.revision.reason, '南门当班检修，改西门')
  assert.ok(revisionDraft.template && revisionDraft.template.entries.length === 2)

  // 重新发布前公开区仍是上一版南门。
  assert.ok(latestPublished().html.includes('南门'))

  // 晚班入口改西门，早班保持东门，重新发布（同一简报的第 2 版）。
  const republished = publishBulletin({
    title: revisionDraft.title,
    template: revisionDraft.template,
    fields: revisionDraft.fields,
    adoptedShifts: ['早班', '晚班'],
    entranceOverrides: { 晚班: '西门' },
    customHtml: '',
  }, revisionDraft.revision)
  assert.equal(republished.version, 2)
  assert.equal(republished.bulletinId, version.bulletinId)
  const nextHtml = latestPublished().html
  assert.ok(nextHtml.includes('西门'))
  assert.ok(!nextHtml.includes('晚班入口：南门'))
  assert.ok(nextHtml.includes('早班入口：东门'))
  const lateEntry = republished.entries.find(e => e.shift === '晚班')
  const earlyEntry = republished.entries.find(e => e.shift === '早班')
  assert.equal(lateEntry.entrance, '西门')
  assert.equal(earlyEntry.entrance, '东门')

  // 已办结早班的历史指引回执仍保留东门及当时正文。
  const after = readLedger()
  const kept = after.handovers.find(h => h.id === earlyId)
  assert.equal(kept.state, '已办结')
  assert.ok(kept.receipt.body.includes('东门'))
})

test('普通样张：段落、换行、强调正常显示', () => {
  const parsed = parseTemplateHtml('plain.html', PLAIN_TEMPLATE)
  const version = publishBulletin({
    title: '普通简报', template: parsed, fields: { 集合地点: '西侧大厅' },
    adoptedShifts: [], entranceOverrides: {}, customHtml: '',
  })
  assert.ok(version.html.includes('<strong>准时</strong>'))
  assert.ok(version.html.includes('<em>联系值班台</em>'))
  assert.ok(version.html.includes('<br>'))
  assert.ok(version.html.includes('西侧大厅'))
})

test('手工正文：随填随存且重开后草稿与正文都保留，发布前不影响公开区', () => {
  const d = emptyDraft()
  saveDraft({ bulletinId: d.bulletinId, customHtml: '<p>手工编写的段落</p>' })
  const reopened = readDraft()
  assert.equal(reopened.customHtml, '<p>手工编写的段落</p>')
  assert.equal(composeDraftHtml(reopened), '<p>手工编写的段落</p>')
  // 手工正文同样要净化：写入的 span/title 不进入成品。
  saveDraft({ bulletinId: reopened.bulletinId, customHtml: '<p title="x">a<span>b</span><strong>c</strong></p>' })
  const version = publishBulletin({
    title: '手工简报', template: null, fields: {}, adoptedShifts: [],
    entranceOverrides: {}, customHtml: readDraft().customHtml,
  })
  assert.ok(version.html.includes('<strong>c</strong>'))
  assert.ok(!/span|title=/.test(version.html))
})
