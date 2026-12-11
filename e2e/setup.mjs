// 为 Node 注入 jsdom 全局环境（DOMParser / document / localStorage 等）。
import { JSDOM } from 'jsdom'

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://127.0.0.1:5173/' })
const { window } = dom

globalThis.window = window
globalThis.document = window.document
globalThis.DOMParser = window.DOMParser
globalThis.Node = window.Node
globalThis.Element = window.Element
globalThis.DocumentFragment = window.DocumentFragment
globalThis.HTMLElement = window.HTMLElement
globalThis.localStorage = window.localStorage
globalThis.Event = window.Event
globalThis.File = window.File
