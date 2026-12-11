// 测试用解析钩子：把 '@/...' 与 '/src/...' 映射到 frontend/src，并补 .ts 扩展名。
// 当 desk.js 以 ?ui= / ?dbg= 方式重新载入时，整套前端模块都强制重新求值，
// 让模块内的 document/localStorage 绑定到当前 jsdom 窗口。
import { pathToFileURL } from 'node:url'
import { existsSync } from 'node:fs'
import { dirname, resolve as resolvePath } from 'node:path'

const SRC = '/workspace/frontend/src'
let reloadGeneration = 0

export async function resolve(specifier, context, nextResolve) {
  const [pathPart] = specifier.split('?')
  let base = null
  if (pathPart.startsWith('@/')) base = `${SRC}/${pathPart.slice(2)}`
  else if (pathPart.startsWith('/src/')) base = `${SRC}/${pathPart.slice(5)}`
  else if (pathPart.startsWith('/desk.js')) base = '/workspace/frontend/desk.js'
  else if (pathPart.startsWith('./') || pathPart.startsWith('../')) {
    base = resolvePath(dirname(new URL(context.parentURL).pathname), pathPart)
  }
  if (base) {
    const tries = [base, `${base}.ts`, `${base}/index.ts`]
    const found = tries.find(path => existsSync(path))
    if (found) {
      const url = pathToFileURL(found).href
      if (specifier.includes('?ui=') || specifier.includes('?dbg=')) reloadGeneration += 1
      return { url: reloadGeneration ? `${url}?reload=${reloadGeneration}` : url, shortCircuit: true }
    }
  }
  return nextResolve(specifier, context)
}
