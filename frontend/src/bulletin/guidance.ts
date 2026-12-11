// 从已发布简报生成各班自己的入口指引。
// 每个班次只能收到自己的轮次、入口和共同集合地点，而不是整份简报正文。

import type { PublishedVersion } from './store'
import type { ShiftName } from './template'

export type GuidancePayload = {
  bulletinId: string
  version: number
  title: string
  shift: ShiftName
  entrance: string
  assemblyPoint: string
  body: string
}

export function buildGuidance(version: PublishedVersion, shift: ShiftName): GuidancePayload | null {
  const entry = version.entries.find(item => item.shift === shift)
  if (!entry) return null
  const lines = [`轮次：${shift}`, `入口：${entry.entrance}`]
  if (version.assemblyPoint) lines.push(`集合地点：${version.assemblyPoint}`)
  return {
    bulletinId: version.bulletinId,
    version: version.version,
    title: version.title,
    shift,
    entrance: entry.entrance,
    assemblyPoint: version.assemblyPoint,
    body: lines.join('\n'),
  }
}

export function guidanceAvailable(version: PublishedVersion): ShiftName[] {
  return version.entries.map(entry => entry.shift)
}
