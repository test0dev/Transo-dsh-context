import { createElement as h } from 'react'
import assert from 'node:assert/strict'
import { describe, test } from 'vitest'
import { makeToolCallPanel } from '../../../src/client/components/toolCallPanel'
import { fmtTime } from '../../../src/client/format'
import { DICT_EN } from '../../../src/client/i18n'
import type { RequestRecord, SurfaceNode } from '../../../src/shared/types'
import { click, fireScroll, makeKit, mount, pinScroll, query, queryAll, settle, text, typeText } from '../helpers/kit'

const kit = makeKit()
const Panel = makeToolCallPanel(kit)
const T0 = 1_700_000_000_000

function toolNode(seq: number, tool: string | undefined, start: number | undefined, end: number | undefined, err = false): SurfaceNode {
  return {
    seq,
    cat: 'tool',
    tokens: 1,
    ...(tool === undefined ? {} : { tool }),
    ...(start === undefined ? {} : { start }),
    ...(end === undefined ? {} : { time: end }),
    ...(err ? { err: true } : {}),
  }
}

function request(seq: number, turn: number, step: number): RequestRecord {
  return { seq, time: T0 + seq * 1000, total: 10, system: 0, tools: 0, user: 0, inject: 0, assistant: 0, tool: 0, turn, step }
}

function richNodes(): SurfaceNode[] {
  return [
    toolNode(1, 'early', T0 + 100, T0 + 200),
    toolNode(3, 'web_search', T0 + 1000, T0 + 3300),
    toolNode(6, 'read_file', T0 + 6000, T0 + 6200),
    toolNode(10, 'MCP PubMed', T0 + 10_000, T0 + 15_600),
    toolNode(16, 'bash', T0 + 16_000, T0 + 28_400, true),
    toolNode(20, undefined, undefined, T0 + 20_000),
  ]
}

const richRequests = [request(2, 1, 1), request(8, 2, 1), request(14, 3, 1)]

function rows(m: { container: ParentNode }): string[] {
  return queryAll(m.container, '.lc-tc-rowbtn').map(row => text(row))
}

describe('ToolCallPanel — rendering', () => {
  test('lists every call with step, tool, start and duration, plus the totals and per-tool rail', async () => {
    const located: number[] = []
    const m = await mount(h(Panel, {
      nodes: richNodes(),
      archive: [],
      requests: richRequests,
      onLocate: (seq: number) => { located.push(seq) },
    }))
    try {
      assert.equal(text(query(m.container, '.lc-card-title-text')), 'Tool Calls')
      const sub = text(query(m.container, '.lc-card-sub'))
      assert.ok(sub.includes('6 calls'), sub)
      assert.ok(sub.includes('20.6s total'), sub)
      assert.ok(sub.includes('1 failed'), sub)
      const rendered = rows(m)
      assert.equal(rendered.length, 6)
      assert.ok(rendered[0].includes('T3 S1'), 'the newest call leads by default')
      assert.ok(rendered[0].includes('?'), 'an unnamed tool reads as a placeholder')
      assert.ok(rendered[0].includes('—'), 'a missing start reads as a dash')
      assert.ok(rendered[1].includes('bash'))
      assert.ok(rendered[1].includes(fmtTime(T0 + 16_000)))
      assert.ok(rendered[1].includes('12.4s'))
      assert.equal(queryAll(m.container, '.lc-tc-dur-slow').length, 1, 'only the 12.4s call is slow')
      assert.equal(queryAll(m.container, '.lc-tc-err').length, 1, 'the failed call carries the error dot')
      assert.ok(rendered[2].includes('T2 S1'))
      assert.ok(rendered[2].includes('MCP PubMed'))
      assert.ok(rendered[3].includes('T1 S1'))
      assert.ok(rendered[5].includes('early'))
      assert.ok(rendered[5].includes('—'), 'a call before the first request carries no step')

      const railNames = queryAll(m.container, '.lc-tc-name').map(el => text(el))
      assert.deepEqual(railNames, ['bash', 'MCP PubMed', 'web_search', 'read_file', 'early', '?'])
      const railMs = queryAll(m.container, '.lc-tc-ms').map(el => text(el))
      assert.deepEqual(railMs, ['12.4s', '5.6s', '2.3s', '200ms', '100ms', '—'])
      assert.equal(queryAll(m.container, '.lc-tc-n').map(el => text(el))[0], '×1')

      await click(query(m.container, '.lc-tc-rowbtn'))
      assert.deepEqual(located, [20])

      await click(query(m.container, '.lc-tc-tool'))
      assert.equal(rows(m).length, 1, 'the rail filters to the picked tool')
      assert.equal(query<HTMLInputElement>(m.container, 'input.lc-fa-search').value, 'bash')
      assert.equal(query(m.container, '.lc-tc-tool').getAttribute('aria-pressed'), 'true')
      await click(query(m.container, '.lc-tc-tool'))
      assert.equal(rows(m).length, 6, 'picking the same tool clears the filter')
      assert.equal(query<HTMLInputElement>(m.container, 'input.lc-fa-search').value, '')

      await click(query(m.container, '.lc-tc-tool'))
      await typeText(query<HTMLInputElement>(m.container, 'input.lc-fa-search'), 'read')
      assert.equal(rows(m).length, 1, 'typing replaces the rail pick')
      assert.equal(query(m.container, '.lc-tc-tool').getAttribute('aria-pressed'), 'false')
      assert.ok(rows(m)[0].includes('read_file'))

      await typeText(query<HTMLInputElement>(m.container, 'input.lc-fa-search'), 'zzz')
      assert.equal(text(query(m.container, '.lc-empty')), 'No calls match the current filter')
    } finally {
      await m.unmount()
    }
  })

  test('the sort control orders by newest, slowest and step', async () => {
    const m = await mount(h(Panel, {
      nodes: richNodes(),
      archive: [],
      requests: richRequests,
      onLocate: () => {},
    }))
    try {
      const buttonOf = (label: string): HTMLElement => {
        const found = queryAll(m.container, '.lc-gran-btn').find(b => text(b) === label)
        assert.ok(found !== undefined, `no sort button ${label}`)
        return found
      }
      await click(buttonOf('Slowest'))
      assert.ok(rows(m)[0].includes('bash'))
      assert.equal(buttonOf('Slowest').getAttribute('aria-pressed'), 'true')
      await click(buttonOf('By step'))
      assert.ok(rows(m)[0].includes('early'))
      assert.ok(rows(m).at(-1)?.includes('?'))
      assert.equal(buttonOf('By step').getAttribute('aria-pressed'), 'true')
    } finally {
      await m.unmount()
    }
  })

  test('an empty session keeps the header total hidden and names the state; failed and loading sessions reserve the lane', async () => {
    const empty = await mount(h(Panel, { nodes: [], archive: [], requests: [], onLocate: () => {}, state: 'ready' }))
    assert.equal(text(query(empty.container, '.lc-card-sub')), '0 calls')
    assert.equal(text(query(empty.container, '.lc-empty')), 'No tool calls in this session')
    assert.equal(queryAll(empty.container, '.lc-tc-rail').length, 0)
    await empty.unmount()

    const loading = await mount(h(Panel, { nodes: [], archive: [], requests: [], onLocate: () => {}, state: 'loading' }))
    assert.equal(queryAll(loading.container, '.lc-loading-lane').length, 1)
    await loading.unmount()

    const failed = await mount(h(Panel, { nodes: [], archive: [], requests: [], onLocate: () => {}, state: 'failed' }))
    assert.equal(text(query(failed.container, '.lc-empty')), DICT_EN['detail.loadFailed'])
    assert.equal(queryAll(failed.container, 'button').some(b => text(b) === DICT_EN['detail.loadFailed']), false)
    await failed.unmount()

    const retry = await mount(h(Panel, {
      nodes: [],
      archive: [],
      requests: [],
      onLocate: () => {},
      state: 'failed',
      onRetry: () => {},
    }))
    assert.ok(queryAll(retry.container, 'button').some(b => text(b) === DICT_EN['detail.loadFailed']), 'a retry button appears when the host offers one')
    await retry.unmount()
  })

  test('a partial history notes the loaded share and an unknown duration marks the total as a lower bound', async () => {
    const m = await mount(h(Panel, {
      nodes: richNodes(),
      archive: [],
      requests: richRequests,
      partial: true,
      onLocate: () => {},
    }))
    try {
      assert.equal(text(query(m.container, '.lc-tc-partial')), 'Loading the full history (6 calls shown)…')
      assert.ok(text(query(m.container, '.lc-card-sub')).includes('≈20.6s total'))
      assert.ok(query(m.container, '.lc-card-sub').getAttribute('title')?.includes('lower bound'))
    } finally {
      await m.unmount()
    }
    const complete = await mount(h(Panel, {
      nodes: richNodes().filter(node => node.start !== undefined),
      archive: [],
      requests: richRequests,
      onLocate: () => {},
    }))
    assert.equal(queryAll(complete.container, '.lc-tc-partial').length, 0)
    assert.equal(query(complete.container, '.lc-card-sub').getAttribute('title'), null)
    await complete.unmount()
  })
})

  test('a tool with an untimed call marks its rail figure as a lower bound', async () => {
    const m = await mount(h(Panel, {
      nodes: [toolNode(3, 'bash', T0, T0 + 2000), toolNode(6, 'bash', undefined, undefined)],
      archive: [],
      requests: [],
      onLocate: () => {},
    }))
    try {
      assert.equal(text(query(m.container, '.lc-tc-ms')), '≈2.0s')
      assert.ok(query(m.container, '.lc-tc-tool').getAttribute('title')?.includes('≈2.0s'))
    } finally {
      await m.unmount()
    }
  })

describe('ToolCallPanel — row windowing', () => {
  test('a long log renders a bounded window with truthful pads and keeps scrolling', async () => {
    const nodes = Array.from({ length: 200 }, (_, index) => toolNode(index + 1, 'bash', T0 + index * 100, T0 + index * 100 + 50))
    const m = await mount(h(Panel, { nodes, archive: [], requests: [], onLocate: () => {} }))
    try {
      const list = query<HTMLElement>(m.container, '.lc-tc-list')
      assert.ok(queryAll(m.container, '.lc-tc-rowbtn').length < 200, 'a bounded first paint')
      assert.ok(queryAll<HTMLElement>(m.container, '.lc-row-pad').length >= 1)
      pinScroll(list, 2800)
      await fireScroll(list)
      await settle(40)
      await fireScroll(list)
      await settle(20)
      const pads = queryAll<HTMLElement>(m.container, '.lc-row-pad')
      assert.equal(pads.length, 2, 'a scrolled window keeps both pads')
      assert.ok(Number.parseFloat(pads[0].style.height) > 0)
      assert.ok(Number.parseFloat(pads[1].style.height) > 0)
      assert.ok(queryAll(m.container, '.lc-tc-rowbtn').length < 200)
    } finally {
      await m.unmount()
    }
  })
})
