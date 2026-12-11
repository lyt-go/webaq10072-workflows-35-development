// 现场简报成品净化：公开正文只保留段落、加粗、换行和强调。
// 普通 span、title 等属性、表格结构以及其它任何标签都不进入成品。

const INLINE_ALLOWED = new Set(['EM', 'STRONG'])
// 这些元素视为块级边界：转换时分段，避免表格行、div 里的文字粘连
//（复现“轮次入口早班东门”这类问题）。
const BLOCK_TAGS = new Set([
  'P', 'DIV', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'MAIN',
  'TABLE', 'THEAD', 'TBODY', 'TR', 'UL', 'OL', 'LI',
  'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'HR',
])
// 这些元素的文本内容本身不是正文，整体丢弃。
const DROP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'IFRAME', 'OBJECT', 'EMBED'])

type Piece =
  | { type: 'text'; value: string }
  | { type: 'br' }
  | { type: 'boundary' }
  | { type: 'open'; tag: string }
  | { type: 'close'; tag: string }

// 把任意节点递归拍平成一串白名单片段；表格等结构只贡献分段边界，不贡献标签。
function flatten(node: Node, pieces: Piece[]) {
  if (node.nodeType === Node.TEXT_NODE) {
    if (node.textContent) pieces.push({ type: 'text', value: node.textContent })
    return
  }
  if (node.nodeType !== Node.ELEMENT_NODE || !(node instanceof Element)) return
  const tag = node.tagName
  if (DROP_TAGS.has(tag)) return
  if (tag === 'BR') {
    pieces.push({ type: 'br' })
    return
  }
  const isBlock = BLOCK_TAGS.has(tag)
  if (isBlock && pieces.length && pieces[pieces.length - 1].type !== 'boundary') pieces.push({ type: 'boundary' })
  if (INLINE_ALLOWED.has(tag)) pieces.push({ type: 'open', tag: tag.toLowerCase() })
  for (const child of Array.from(node.childNodes)) flatten(child, pieces)
  if (INLINE_ALLOWED.has(tag)) pieces.push({ type: 'close', tag: tag.toLowerCase() })
  if (isBlock && pieces.length && pieces[pieces.length - 1].type !== 'boundary') pieces.push({ type: 'boundary' })
}

// 按块级边界切成段落；段内的 <br> 保留。
function buildHtml(pieces: Piece[]): string {
  const paragraphs: string[] = []
  let current = ''
  const flush = () => {
    const trimmed = current.trim()
    if (trimmed) paragraphs.push(`<p>${trimmed}</p>`)
    current = ''
  }
  for (const piece of pieces) {
    if (piece.type === 'boundary') {
      flush()
    } else if (piece.type === 'br') {
      if (current.trim()) current += '<br>'
    } else if (piece.type === 'text') {
      current += piece.value.replace(/\s+/g, ' ')
    } else if (piece.type === 'open') {
      current += `<${piece.tag}>`
    } else {
      current += `</${piece.tag}>`
    }
  }
  flush()
  return paragraphs.join('')
}

// 返回净化后的 HTML 字符串：只剩 p / strong / em / br。
export function sanitizeBulletinHtml(text: string): string {
  if (!text) return ''
  const doc = new DOMParser().parseFromString(text, 'text/html')
  const pieces: Piece[] = []
  for (const child of Array.from(doc.body.childNodes)) flatten(child, pieces)
  return buildHtml(pieces)
}

// 供编辑台公开区直接渲染：净化后再挂到容器上，避免任何未过滤内容进入 DOM。
export function renderBulletin(article: HTMLElement, text: string) {
  const holder = document.createElement('div')
  holder.innerHTML = sanitizeBulletinHtml(text)
  article.replaceChildren(...Array.from(holder.childNodes))
}

// 仅提取纯文本，用于占位替换等场景。
export function plainText(html: string): string {
  const holder = document.createElement('div')
  holder.innerHTML = html
  return (holder.textContent ?? '').replace(/\s+/g, ' ').trim()
}
