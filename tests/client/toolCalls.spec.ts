// @vitest-environment node

import assert from 'node:assert/strict'
import { describe, test } from 'vitest'
import { sortToolCallRows, toolCallMatches, toolCallRowsOf, toolCallStatsOf, toolCallTotalsOf, type ToolCallRow } from '../../src/client/toolCalls'
import type { RequestRecord, SurfaceNode } from '../../src/shared/types'

const T0 = 1_700_000_000_000

function toolNode(seq: number, over: Partial<SurfaceNode> = {}): SurfaceNode {
  return { seq, cat: 'tool', tokens: 1, ...over }
}

function request(seq: number, turn?: number, step?: number): RequestRecord {
  return { seq, time: T0 + seq * 1000, total: 10, system: 0, tools: 0, user: 0, inject: 0, assistant: 0, tool: 0, ...(turn === undefined ? {} : { turn }), ...(step === undefined ? {} : { step }) }
}

function row(seq: number, over: Partial<ToolCallRow> = {}): ToolCallRow {
  return { seq, tool: 'bash', ms: seq * 100, err: false, ...over }
}

describe('toolCallRowsOf', () => {
  test('keeps tool results from the surface and the archive, names unknown tools, and sorts by seq', () => {
    const nodes = [
      toolNode(10, { tool: 'bash', start: T0 + 1000, time: T0 + 3000 }),
      toolNode(12, { cat: 'user', text: 'hello' }),
      toolNode(14, { tool: '', start: T0, time: undefined }),
      toolNode(16, { time: T0 + 6000 }),
      toolNode(18, { tool: 'read', start: T0 + 9000, time: T0 + 8000 }),
    ]
    const archive = [toolNode(20, { tool: 'grep', start: T0 + 500, time: T0 + 900, err: true, gone: 30 })]
    const rows = toolCallRowsOf(nodes, archive, [])
    assert.deepEqual(
      rows.map(r => r.seq),
      [10, 14, 16, 18, 20],
    )
    assert.deepEqual(
      rows.map(r => r.tool),
      ['bash', '?', '?', 'read', 'grep'],
    )
    assert.equal(rows[0].ms, 2000)
    assert.equal(rows[1].start, T0)
    assert.equal(rows[1].ms, undefined, 'a missing end books no duration')
    assert.equal(rows[2].start, undefined)
    assert.equal(rows[2].ms, undefined, 'a missing start books no duration')
    assert.equal(rows[3].ms, undefined, 'an inverted pair books no duration')
    assert.equal(rows[4].ms, 400)
    assert.equal(rows[4].err, true)
    assert.equal(rows[4].gone, 30, 'an archived row carries its removal boundary for the jump')
    assert.equal(rows[0].gone, undefined)
    assert.equal(rows[0].err, false)
  })

  test('stamps the calling step from the last request before the result', () => {
    const nodes = [
      toolNode(1, { tool: 'bash', start: T0, time: T0 + 10 }),
      toolNode(10, { tool: 'bash', start: T0, time: T0 + 10 }),
      toolNode(14, { tool: 'read', start: T0, time: T0 + 10 }),
      toolNode(16, { tool: 'grep', start: T0, time: T0 + 10 }),
      toolNode(20, { tool: 'grep', start: T0, time: T0 + 10 }),
    ]
    const rows = toolCallRowsOf(nodes, [], [request(2, 1, 1), request(8, 1, 2), request(13), request(15, 2, 1), request(19, 3)])
    assert.equal(rows[0].turn, undefined, 'no request precedes the first result')
    assert.deepEqual([rows[1].turn, rows[1].step], [1, 2])
    assert.deepEqual([rows[2].turn, rows[2].step], [1, 2], 'a request without turn and step is not a mark')
    assert.deepEqual([rows[3].turn, rows[3].step], [2, 1])
    assert.deepEqual([rows[4].turn, rows[4].step], [2, 1], 'a request without a step is not a mark')
  })
})

describe('toolCallMatches', () => {
  test('an empty query matches every row and a query matches the tool name case-insensitively', () => {
    const bash = row(1, { tool: 'Bash' })
    assert.equal(toolCallMatches(bash, ''), true)
    assert.equal(toolCallMatches(bash, 'ba'), true)
    assert.equal(toolCallMatches(bash, 'read'), false)
  })
})

describe('sortToolCallRows', () => {
  const rows = [row(1, { ms: 200 }), row(3, { ms: 300 }), row(5, { ms: undefined })]

  test('latest sorts newest first and step sorts oldest first without mutating the input', () => {
    assert.deepEqual(
      sortToolCallRows(rows, 'latest').map(r => r.seq),
      [5, 3, 1],
    )
    assert.deepEqual(
      sortToolCallRows(rows, 'step').map(r => r.seq),
      [1, 3, 5],
    )
    assert.deepEqual(
      rows.map(r => r.seq),
      [1, 3, 5],
    )
  })

  test('slowest puts the longest first, unknown durations last, and breaks ties by newest', () => {
    assert.deepEqual(
      sortToolCallRows(rows, 'slowest').map(r => r.seq),
      [3, 1, 5],
    )
    const tied = [row(2, { ms: 500 }), row(4, { ms: 500 })]
    assert.deepEqual(
      sortToolCallRows(tied, 'slowest').map(r => r.seq),
      [4, 2],
    )
  })
})

describe('toolCallStatsOf', () => {
  test('groups calls and totals by tool, then orders by time, calls and name', () => {
    const rows = [
      row(1, { tool: 'bash', ms: 100, err: true }),
      row(2, { tool: 'bash', ms: 100 }),
      row(3, { tool: 'read', ms: 300 }),
      row(4, { tool: 'zzz', ms: 50 }),
      row(5, { tool: 'aaa', ms: 50 }),
      row(6, { tool: 'missing', ms: undefined }),
      row(7, { tool: 'missing', ms: 25 }),
    ]
    const stats = toolCallStatsOf(rows)
    assert.deepEqual(
      stats.map(s => s.name),
      ['read', 'bash', 'aaa', 'zzz', 'missing'],
    )
    assert.deepEqual(stats[1], { name: 'bash', calls: 2, ms: 200, unknown: 0 })
    assert.deepEqual(stats[4], { name: 'missing', calls: 2, ms: 25, unknown: 1 }, 'an untimed call counts as unknown, not as time')
  })
})

describe('toolCallTotalsOf', () => {
  test('counts calls, known time, failures and rows without timing', () => {
    const totals = toolCallTotalsOf([row(1, { ms: 100 }), row(2, { ms: undefined, err: true }), row(3, { ms: 50, err: true })])
    assert.deepEqual(totals, { calls: 3, ms: 150, failed: 2, unknown: 1 })
  })
})
