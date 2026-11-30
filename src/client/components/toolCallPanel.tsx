import { memo, useCallback, useMemo, useRef, useState, type ComponentType, type ReactElement } from 'react'
import type { RequestRecord, SurfaceNode } from '../../shared/types'
import type { DetailState } from '../timelineSource'
import type { ViewKit } from '../viewkit'
import { nameColorOf } from '../nameColor'
import { SLOW_MS } from '../commands'
import { sortToolCallRows, TOOL_CALL_SORTS, toolCallMatches, toolCallRowsOf, toolCallStatsOf, toolCallTotalsOf } from '../toolCalls'
import type { ToolCallRow, ToolCallSort } from '../toolCalls'
import { IconGauge } from '../primitives'
import { ClearableInput } from './clearableInput'
import { makeDetailNote } from './detailNote'
import { LoadingLane } from './skeleton'
import { useSurfaceWindow } from './useRowWindow'
import { remoteStateOf } from './useRemoteState'

export interface ToolCallPanelProps {
  nodes: readonly SurfaceNode[]
  archive: readonly SurfaceNode[]
  requests: readonly RequestRecord[]
  partial?: boolean
  onLocate: (seq: number, gone?: number) => void
  state?: DetailState
  onRetry?: () => void
}

const ROW_ESTIMATE = 28

const WINDOW_MIN_ROWS = 100

const rowEstimateSize = (): number => ROW_ESTIMATE

export function makeToolCallPanel(kit: ViewKit): ComponentType<ToolCallPanelProps> {
  const { t, fmt, fmtTime, fmtDuration } = kit
  const DetailNote = makeDetailNote(kit)

  return memo(function ToolCallPanel(props: ToolCallPanelProps): ReactElement {
    kit.useLocaleTick()
    const [sort, setSort] = useState<ToolCallSort>('latest')
    const [query, setQuery] = useState('')
    const [toolPick, setToolPick] = useState<string | null>(null)
    const listRef = useRef<HTMLDivElement | null>(null)

    const rows = useMemo(
      () => toolCallRowsOf(props.nodes, props.archive, props.requests),
      [props.nodes, props.archive, props.requests],
    )
    const totals = useMemo(() => toolCallTotalsOf(rows), [rows])
    const stats = useMemo(() => toolCallStatsOf(rows), [rows])
    const q = query.trim().toLowerCase()
    const filtered = useMemo(() => rows.filter(row => toolCallMatches(row, q)), [rows, q])
    const shown = useMemo(() => sortToolCallRows(filtered, sort), [filtered, sort])
    const getKey = useCallback((index: number): string => String(shown[index].seq), [shown])
    const scope = useSurfaceWindow(listRef, {
      count: shown.length,
      getKey,
      estimateSize: rowEstimateSize,
      minCount: WINDOW_MIN_ROWS,
      overscan: 240,
      seed: 10,
    })
    const remote = remoteStateOf(rows.length, props.state, props.onRetry, false)
    let topMs = 1
    for (const stat of stats) if (stat.ms > topMs) topMs = stat.ms
    const durationOf = (ms: number, unknown: number): string => (unknown > 0 && ms > 0 ? '≈' : '') + fmtDuration(ms)
    const totalLabel = durationOf(totals.ms, totals.unknown)
    const changeQuery = (value: string): void => {
      setToolPick(null)
      setQuery(value)
    }
    const pickTool = (name: string): void => {
      if (toolPick === name) {
        setToolPick(null)
        setQuery('')
        return
      }
      setToolPick(name)
      setQuery(name)
    }

    const rowOf = (row: ToolCallRow, index: number): ReactElement => {
      const step = row.turn !== undefined && row.step !== undefined
        ? t('browser.stepAt', { t: row.turn, s: row.step })
        : '—'
      return (
        <div key={row.seq} className={'lc-tc-row' + (index % 2 === 0 ? ' lc-tc-row-alt' : '')} ref={scope.measure(String(row.seq))}>
          <button
            type="button"
            className="lc-tc-rowbtn"
            tabIndex={scope.tabIndexFor(String(row.seq))}
            title={t('tc.locate')}
            onClick={() => { props.onLocate(row.seq, row.gone) }}
          >
            <span className="lc-tc-step">{step}</span>
            <span className="lc-tc-toolname" title={row.tool}>
              {row.err ? <i className="lc-tc-err" title={t('node.failed')} /> : null}
              <span className="lc-tc-tooltext">{row.tool}</span>
            </span>
            <span className="lc-tc-start">{row.start !== undefined ? fmtTime(row.start) : '—'}</span>
            <span className={'lc-tc-dur' + (row.ms !== undefined && row.ms >= SLOW_MS ? ' lc-tc-dur-slow' : '')}>
              {row.ms !== undefined ? fmtDuration(row.ms) : '—'}
            </span>
          </button>
        </div>
      )
    }

    const rail = stats.length === 0 ? null : (
      <div className="lc-tc-rail">
        <div className="lc-tc-rail-h">{t('tc.byTool')}</div>
        <div className="lc-tc-tools" role="group" aria-label={t('tc.byTool')}>
          {stats.map((stat) => {
            const color = nameColorOf(stat.name)
            const share = stat.ms / topMs
            const dur = durationOf(stat.ms, stat.unknown)
            return (
              <button
                key={stat.name}
                type="button"
                className={'lc-tc-tool' + (toolPick === stat.name ? ' lc-tc-tool-on' : '')}
                aria-pressed={toolPick === stat.name}
                title={t('tc.toolTip', { name: stat.name, n: fmt(stat.calls), dur })}
                onClick={() => { pickTool(stat.name) }}
              >
                <i className="lc-tc-dot" style={{ background: color }} />
                <span className="lc-tc-name">{stat.name}</span>
                <span className="lc-tc-n">{'×' + fmt(stat.calls)}</span>
                <span className="lc-tc-ms">{dur}</span>
                <i
                  className="lc-tc-bar"
                  style={{ width: `calc(${Math.round(share * 100)}% - ${Math.round(share * 12)}px)`, background: color }}
                />
              </button>
            )
          })}
        </div>
      </div>
    )

    const body = remote.kind === 'loading'
      ? <LoadingLane className="lc-tc-lane" />
      : remote.kind === 'failed'
        ? <DetailNote state="failed" onRetry={remote.retry} className="lc-empty lc-lane" />
        : rows.length === 0
          ? <div className="lc-empty lc-lane">{t('tc.empty')}</div>
          : shown.length === 0
            ? <div className="lc-empty lc-lane">{t('tc.noMatch')}</div>
            : (
              <>
                <div className="lc-tc-head" aria-hidden="true">
                  <span>{t('tc.col.step')}</span>
                  <span>{t('tc.col.tool')}</span>
                  <span>{t('tc.col.start')}</span>
                  <span>{t('tc.col.dur')}</span>
                </div>
                <div className="lc-tc-list" ref={listRef} onKeyDown={scope.onKeyDown}>
                  {scope.topPad > 0
                    ? <div className="lc-row-pad" style={{ height: scope.topPad }} aria-hidden="true" />
                    : null}
                  {shown.slice(scope.from, scope.to + 1).map((row, i) => rowOf(row, scope.from + i))}
                  {scope.bottomPad > 0
                    ? <div className="lc-row-pad" style={{ height: scope.bottomPad }} aria-hidden="true" />
                    : null}
                </div>
              </>
            )

    return (
      <div className="lc-card lc-tc-card lc-col flex-1 min-w-[min(360px,100%)]">
        <div className="lc-card-title">
          <span className="lc-card-title-text">
            <IconGauge size={14} />
            {t('tc.title')}
          </span>
          <span className="lc-card-sub" title={totals.unknown > 0 ? t('tc.unknownTip') : undefined}>
            {t('tc.calls', { n: fmt(totals.calls) })}
            {totals.calls > 0 ? ' · ' + t('tc.total', { dur: totalLabel }) : null}
            {totals.failed > 0 ? <em className="lc-tc-fail">{' · ' + t('tc.failed', { n: fmt(totals.failed) })}</em> : null}
          </span>
          <span className="lc-gran" role="group" title={t('tc.sortTip')}>
            {TOOL_CALL_SORTS.map(k => (
              <button
                key={k}
                type="button"
                className={'lc-gran-btn' + (sort === k ? ' lc-gran-on' : '')}
                aria-pressed={sort === k}
                onClick={() => { setSort(k) }}
              >
                {t('tc.sort.' + k)}
              </button>
            ))}
          </span>
        </div>
        <div className="lc-tc-body">
          {rail}
          <div className="lc-tc-main">
            <div className="lc-tc-ctl">
              <ClearableInput
                className="lc-fa-search"
                value={query}
                placeholder={t('tc.search')}
                clearLabel={t('field.clear')}
                onChange={changeQuery}
              />
              <span className="lc-tc-shown">{t('tc.shown', { n: fmt(shown.length), total: fmt(rows.length) })}</span>
            </div>
            {body}
            {props.partial === true && rows.length > 0
              ? <div className="lc-tc-partial">{t('tc.partial', { n: fmt(rows.length) })}</div>
              : null}
          </div>
        </div>
      </div>
    )
  })
}
