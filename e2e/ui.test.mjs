import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'

const DESK_HTML = 'file:///workspace/frontend/desk.html'

const MIXED_TABLE_HTML = `<!doctype html><html><body>
<h1>南门轮值简报</h1>
<p>集合地点：{{集合地点}}</p>
<p title="提示">普通段落 <span>不带格式文字</span></p>
<table>
  <tr><th>轮次</th><th>入口</th></tr>
  <tr><td>早班</td><td>东门</td></tr>
  <tr><td>晚班</td><td>南门</td></tr>
</table>
</body></html>`

function bootDom() {
  const dom = new JSDOM(readFileSync('/workspace/frontend/desk.html', 'utf8'), {
    url: 'http://127.0.0.1:5173/desk.html',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  })
  return dom
}

let dom
let window
let document

beforeEach(() => {
  dom = bootDom()
  window = dom.window
  document = window.document
  window.localStorage.clear()
})

async function loadDesk() {
  // 让全局环境在整个测试期间都指向当前 jsdom 窗口：desk.js 及其依赖只会在这个窗口的
  // localStorage 上读写；带新查询参数强制重新求值，模拟“关掉页面再重开”。
  globalThis.window = window
  globalThis.document = document
  globalThis.DOMParser = window.DOMParser
  globalThis.Node = window.Node
  globalThis.Element = window.Element
  globalThis.HTMLElement = window.HTMLElement
  globalThis.File = window.File
  globalThis.localStorage = window.localStorage
  await import('/desk.js?ui=' + Math.random())
}

function $(selector) {
  const node = document.querySelector(selector)
  assert.ok(node, `页面缺少元素 ${selector}`)
  return node
}

function setInput(input, value) {
  input.value = value
  input.dispatchEvent(new window.Event('input', { bubbles: true }))
}

function setCheckbox(input, checked) {
  input.checked = checked
  input.dispatchEvent(new window.Event('change', { bubbles: true }))
}

function waitFor(condition, timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    const started = Date.now()
    const timer = setInterval(() => {
      try {
        if (condition()) {
          clearInterval(timer)
          resolve()
        } else if (Date.now() - started > timeoutMs) {
          clearInterval(timer)
          reject(new Error('等待界面条件超时'))
        }
      } catch (cause) {
        clearInterval(timer)
        reject(cause)
      }
    }, 10)
  })
}

test('界面端到端：导入样张→填写→预览净化→发布→分班送交→退回→修订重发', async () => {
  await loadDesk()

  // 初始公开区提示无正式版本。
  assert.match($('#published-meta').textContent, /尚无正式发布/)

  // 模拟选择本地样张文件。
  const fileInput = $('#template-file')
  const file = new window.File([MIXED_TABLE_HTML], '南门轮值.html', { type: 'text/html' })
  Object.defineProperty(fileInput, 'files', { value: [file], configurable: true })
  fileInput.dispatchEvent(new window.Event('change', { bubbles: true }))
  await waitFor(() => $('#template-info').textContent.includes('南门轮值.html'))

  assert.match($('#template-info').textContent, /南门轮值\.html/)
  assert.equal($('#entries-box').hidden, false)

  // 填写集合地点“西侧大厅”。
  const fieldInput = $('#fields-box input')
  setInput(fieldInput, '西侧大厅')

  // 勾选两个班次，把表格行整理成段落。
  const checkboxes = [...document.querySelectorAll('#entries-list input[type=checkbox]')]
  assert.deepEqual(checkboxes.map(c => c.value), ['早班', '晚班'])
  checkboxes.forEach(c => setCheckbox(c, true))

  // 草稿预览：集合地点已填入，表格结构不出现，强调/段落正常。
  const preview = $('#draft-preview')
  assert.ok(preview.textContent.includes('西侧大厅'))
  assert.ok(preview.textContent.includes('早班入口：东门'))
  assert.ok(preview.textContent.includes('晚班入口：南门'))
  assert.equal(preview.querySelectorAll('table,span').length, 0)

  // 中途重开：草稿随填随存在 localStorage；用同一份窗口的全新 DOM 重新执行 desk.js，
  // 等价于关掉页面再打开（内存状态丢弃，localStorage 保留）。
  window.document.open()
  window.document.write(readFileSync('/workspace/frontend/desk.html', 'utf8'))
  window.document.close()
  document = window.document
  await loadDesk()
  assert.equal(document.querySelector('#fields-box input').value, '西侧大厅')
  assert.deepEqual([...document.querySelectorAll('#entries-list input[type=checkbox]')].map(c => c.checked), [true, true])

  // 正式保存前公开区仍提示无发布版本（本用例无旧通知）。
  assert.match($('#published-meta').textContent, /尚无正式发布/)

  // 正式保存并发布。
  $('#publish').click()
  const published = $('#published')
  assert.ok(published.textContent.includes('西侧大厅'))
  assert.ok(published.textContent.includes('早班入口：东门'))
  assert.ok(published.textContent.includes('晚班入口：南门'))
  assert.equal(published.querySelectorAll('table,span,[title]').length, 0)
  assert.match($('#published-meta').textContent, /第 1 版/)

  // 按班次送交入口指引。
  const dispatchButtons = [...document.querySelectorAll('#dispatch-list button')]
  assert.deepEqual(dispatchButtons.map(b => b.textContent), ['送交早班入口指引', '送交晚班入口指引'])
  dispatchButtons.forEach(b => b.click())
  // 刚送交尚无退回，退回列表为空（容器标题仍在）。
  assert.equal($('#returns-list').children.length, 0)

  // 到接班办理侧核对台账：早班只收东门、晚班只收南门。
  const { readLedger, receiveHandover, resolveHandover } = await import('/src/handover/ledger.ts?ui=' + Math.random())
  let ledger = readLedger()
  const early = ledger.handovers.find(h => h.desk === '早班')
  const late = ledger.handovers.find(h => h.desk === '晚班')
  assert.ok(early.guidance.body.includes('入口：东门') && !early.guidance.body.includes('南门'))
  assert.ok(late.guidance.body.includes('入口：南门') && !late.guidance.body.includes('东门'))
  assert.ok(early.guidance.body.includes('集合地点：西侧大厅'))

  // 早班办结，晚班退回并写退回说明。
  receiveHandover(early.id)
  resolveHandover(early.id, '已办结', '已按东门接班')
  receiveHandover(late.id)
  resolveHandover(late.id, '已退回', '南门当班检修，改西门')

  // 编辑台出现退回待修订条目（重开页面后从台账读取退回记录）。
  window.document.open()
  window.document.write(readFileSync('/workspace/frontend/desk.html', 'utf8'))
  window.document.close()
  document = window.document
  await loadDesk()
  assert.equal($('#returns-box').hidden, false)
  assert.ok($('#returns-list').textContent.includes('南门当班检修，改西门'))

  // 打开原样张待修订稿。
  $('#returns-list button').click()
  assert.match($('#template-info').textContent, /待修订稿/)
  assert.ok($('#template-info').textContent.includes('南门当班检修，改西门'))
  // 原来的填写还在。
  assert.equal(document.querySelector('#fields-box input').value, '西侧大厅')

  // 重新发布前公开区仍是上一版南门。
  assert.ok($('#published').textContent.includes('晚班入口：南门'))

  // 把晚班入口改写为西门。
  const overrideInput = [...document.querySelectorAll('#entries-list input')].find(i => i.placeholder === '南门')
  setInput(overrideInput, '西门')
  assert.ok($('#draft-preview').textContent.includes('晚班入口：西门'))

  // 重新发布。
  $('#publish').click()
  const republished = $('#published')
  assert.match($('#published-meta').textContent, /第 2 版/)
  assert.ok(republished.textContent.includes('晚班入口：西门'))
  assert.ok(republished.textContent.includes('早班入口：东门'))
  assert.ok(!republished.textContent.includes('晚班入口：南门'))

  // 已办结的早班历史指引仍保留东门与当时正文。
  ledger = readLedger()
  const kept = ledger.handovers.find(h => h.id === early.id)
  assert.equal(kept.state, '已办结')
  assert.ok(kept.receipt.body.includes('入口：东门'))
  assert.ok(!kept.receipt.body.includes('西门'))
})

test('界面：不采用样张时公开区保留旧通知，且没有可送交指引', async () => {
  // 预置旧版西门通知（旧键）。
  window.localStorage.setItem('field-bulletin', '<p>旧西门通知</p>')

  await loadDesk()
  assert.ok($('#published').textContent.includes('旧西门通知'))

  const file = new window.File([MIXED_TABLE_HTML], 'mixed.html', { type: 'text/html' })
  const fileInput = $('#template-file')
  Object.defineProperty(fileInput, 'files', { value: [file], configurable: true })
  fileInput.dispatchEvent(new window.Event('change', { bubbles: true }))
  await waitFor(() => !$('#entries-box').hidden || $('#template-info').textContent.includes('mixed.html'))

  // 不勾选任何班次，直接放弃样张。
  $('#abandon-template').click()
  assert.equal($('#entries-box').hidden, true)
  assert.ok($('#published').textContent.includes('旧西门通知'))
  assert.equal($('#dispatch-box').hidden, true)

  // 未采用的样张没有产生任何指引送交。
  const { readLedger } = await import('/src/handover/ledger.ts?ui2=' + Math.random())
  assert.equal(readLedger().handovers.length, 0)
})
