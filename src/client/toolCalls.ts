import type { RequestRecord, SurfaceNode } from '../shared/types'

export interface ToolCallRow {
  seq: number
  tool: string
  start?: number
  ms?: number
  turn?: number
  step?: number
  gone?: number
  err: boolean
}

export type ToolCallSort = 'latest' | 'slowest' | 'step'

export const TOOL_CALL_SORTS: readonly ToolCallSort[] = ['latest', 'slowest', 'step']

export interface ToolCallStat {
  name: string
  calls: number
  ms: number
  unknown: number
}

export interface ToolCallTotals {
  calls: number
  ms: number
  failed: number
  unknown: number
}

interface StepMark {
  seq: number
  turn: number
  step: number
}

function finiteOf(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function stepMarksOf(requests: readonly RequestRecord[]): StepMark[] {
  const marks: StepMark[] = []
  for (const request of requests) {
    if (!finiteOf(request.turn) || !finiteOf(request.step)) continue
    marks.push({ seq: request.seq, turn: request.turn, step: request.step })
  }
  return marks.sort((a, b) => a.seq - b.seq)
}

function markBefore(marks: readonly StepMark[], seq: number): StepMark | undefined {
  let low = 0
  let high = marks.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (marks[mid].seq < seq) low = mid + 1
    else high = mid
  }
  return low > 0 ? marks[low - 1] : undefined
}

export function toolCallRowsOf(
  nodes: readonly SurfaceNode[],
  archive: readonly SurfaceNode[],
  requests: readonly RequestRecord[],
): ToolCallRow[] {
  const marks = stepMarksOf(requests)
  const rows: ToolCallRow[] = []
  for (const node of [...nodes, ...archive]) {
    if (node.cat !== 'tool') continue
    const mark = markBefore(marks, node.seq)
    const start = finiteOf(node.start) ? node.start : undefined
    const end = finiteOf(node.time) ? node.time : undefined
    rows.push({
      seq: node.seq,
      tool: typeof node.tool === 'string' && node.tool !== '' ? node.tool : '?',
      ...(start === undefined ? {} : { start }),
      ...(start !== undefined && end !== undefined && end >= start ? { ms: end - start } : {}),
      ...(mark === undefined ? {} : { turn: mark.turn, step: mark.step }),
      ...(node.gone === undefined ? {} : { gone: node.gone }),
      err: node.err === true,
    })
  }
  return rows.sort((a, b) => a.seq - b.seq)
}

export function toolCallMatches(row: ToolCallRow, query: string): boolean {
  return query === '' || row.tool.toLowerCase().includes(query)
}

function msOf(row: ToolCallRow): number {
  return row.ms === undefined ? -1 : row.ms
}

export function sortToolCallRows(rows: readonly ToolCallRow[], sort: ToolCallSort): ToolCallRow[] {
  const out = rows.slice()
  if (sort === 'slowest') out.sort((a, b) => msOf(b) - msOf(a) || b.seq - a.seq)
  else if (sort === 'step') out.sort((a, b) => a.seq - b.seq)
  else out.sort((a, b) => b.seq - a.seq)
  return out
}

export function toolCallStatsOf(rows: readonly ToolCallRow[]): ToolCallStat[] {
  const stats = new Map<string, ToolCallStat>()
  for (const row of rows) {
    let stat = stats.get(row.tool)
    if (stat === undefined) {
      stat = { name: row.tool, calls: 0, ms: 0, unknown: 0 }
      stats.set(row.tool, stat)
    }
    stat.calls += 1
    if (row.ms === undefined) stat.unknown += 1
    else stat.ms += row.ms
  }
  return [...stats.values()].sort((a, b) => (b.ms - a.ms) || (b.calls - a.calls) || (a.name < b.name ? -1 : 1))
}

export function toolCallTotalsOf(rows: readonly ToolCallRow[]): ToolCallTotals {
  const totals: ToolCallTotals = { calls: rows.length, ms: 0, failed: 0, unknown: 0 }
  for (const row of rows) {
    if (row.ms === undefined) totals.unknown += 1
    else totals.ms += row.ms
    if (row.err) totals.failed += 1
  }
  return totals
}
