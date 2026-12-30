'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import InfoHint from '@/components/InfoHint'
import { COURSE_STATUSES, COURSE_STATUS_STYLES } from '@/lib/course-status'
import { fmtMoney } from '@/lib/expenses'
import {
  DEFAULT_FILTERS, filtersToQuery, matchesPnl, totalsOf,
  type PnlBasis, type PnlCourse, type PnlFilters, type PnlGroup, type PnlKind, type PnlTotals,
} from '@/lib/pnl'
import type { LooseExpense } from '@/lib/pnl-data'
import { panel, panelHead, panelTitle } from '@/lib/ui'

const KINDS: { id: PnlKind; label: string }[] = [
  { id: 'military', label: 'Military' },
  { id: 'civilian', label: 'Civilian' },
  { id: 'internal', label: 'Internal' },
]

const SECTIONS: { basis: PnlBasis; title: string; hint: string }[] = [
  { basis: 'actual', title: 'Done', hint: 'Invoiced, less what the actuals hold.' },
  { basis: 'forecast', title: 'Upcoming, forecast', hint: 'The quoted price, less the COA or what is already booked, whichever is more.' },
  { basis: 'unfinished', title: 'Unfinished books', hint: 'Something needed to work out the net is missing, so these stay out of the totals unless you add them.' },
]

const whole = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
const pct = (n: number | null) => (n === null ? '—' : `${Math.round(n * 100)}%`)
const netColour = (n: number) => (n < 0 ? 'text-pr-red-light' : n > 0 ? 'text-teal-300' : 'text-zinc-400')

function dates(c: PnlCourse): string {
  if (!c.startsAt) return 'No dates'
  const f = (d: string, year: boolean) =>
    new Date(d + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}) })
  return c.endsAt && c.endsAt !== c.startsAt ? `${f(c.startsAt, false)} – ${f(c.endsAt, true)}` : f(c.startsAt, true)
}

const chip = (on: boolean) =>
  `px-2.5 py-1 rounded border text-xs font-medium transition-colors ${
    on ? 'bg-zinc-700 border-zinc-500 text-white' : 'border-zinc-800 text-zinc-500 hover:text-zinc-300 hover:border-zinc-600'
  }`
const field = 'bg-zinc-900 border border-zinc-700 rounded px-2.5 py-1.5 text-sm text-zinc-200 focus:outline-none focus:border-zinc-500 [color-scheme:dark]'

export default function PnlBoard({
  courses, loose, today, initial,
}: {
  courses: PnlCourse[]
  loose: LooseExpense[]
  today: string
  initial: PnlFilters
}) {
  const [filters, setFilters] = useState(initial)
  const [withUnfinished, setWithUnfinished] = useState(false)

  const change = (patch: Partial<PnlFilters>) => {
    const next = { ...filters, ...patch }
    setFilters(next)
    const q = filtersToQuery(next)
    window.history.replaceState(null, '', q ? `?${q}` : window.location.pathname)
  }
  // Kept in the list's own order, so the same choice always writes the same address.
  const flip = <T extends string>(all: readonly T[], on: readonly string[], one: T) =>
    all.filter((x) => (x === one ? !on.includes(x) : on.includes(x)))

  const sectors = useMemo(() => [...new Set(courses.map((c) => c.sector).filter((s): s is string => Boolean(s)))].sort(), [courses])
  const shown = useMemo(() => courses.filter((c) => matchesPnl(c, filters)), [courses, filters])
  const counted = shown.filter((c) => withUnfinished || c.basis !== 'unfinished')
  const total = totalsOf(counted)
  const unfinished = shown.filter((c) => c.basis === 'unfinished').length

  const year = Number(today.slice(0, 4))
  const ranges = [
    { label: 'All time', from: '', to: '' },
    ...[year - 1, year, year + 1].map((y) => ({ label: String(y), from: `${y}-01-01`, to: `${y}-12-31` })),
  ]

  const looseShown = loose.filter((l) => (!filters.from || l.date >= filters.from) && (!filters.to || l.date <= filters.to))
  const changed = filtersToQuery(filters) !== filtersToQuery(DEFAULT_FILTERS)

  return (
    <>
      <div className="space-y-3 mb-6">
        <div className="flex flex-wrap items-center gap-2">
          {ranges.map((r) => (
            <button
              key={r.label} type="button" aria-pressed={filters.from === r.from && filters.to === r.to}
              onClick={() => change({ from: r.from, to: r.to })}
              className={chip(filters.from === r.from && filters.to === r.to)}
            >
              {r.label}
            </button>
          ))}
          <input type="date" aria-label="From" value={filters.from} max={filters.to || undefined} onChange={(e) => change({ from: e.target.value })} className={field} />
          <span className="text-zinc-600 text-sm">to</span>
          <input type="date" aria-label="To" value={filters.to} min={filters.from || undefined} onChange={(e) => change({ to: e.target.value })} className={field} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {KINDS.map((k) => (
            <button
              key={k.id} type="button" aria-pressed={filters.kinds.includes(k.id)}
              onClick={() => change({ kinds: flip(KINDS.map((x) => x.id), filters.kinds, k.id) })}
              className={chip(filters.kinds.includes(k.id))}
            >
              {k.label}
            </button>
          ))}
          <span className="w-px h-5 bg-zinc-800 mx-1" />
          {COURSE_STATUSES.map((s) => (
            <button
              key={s} type="button" aria-pressed={filters.statuses.includes(s)}
              onClick={() => change({ statuses: flip(COURSE_STATUSES, filters.statuses, s) })}
              className={`${chip(filters.statuses.includes(s))} capitalize`}
            >
              {s}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Sector" value={filters.sector} onChange={(e) => change({ sector: e.target.value })} className={field}>
            <option value="">All sectors</option>
            {sectors.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <input
            type="search" aria-label="Search" placeholder="Search client or course" value={filters.q}
            onChange={(e) => change({ q: e.target.value })} className={`${field} w-60 max-w-full`}
          />
          {changed && (
            <button type="button" onClick={() => change(DEFAULT_FILTERS)} className="text-xs text-zinc-500 hover:text-white transition-colors">
              Reset
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-zinc-800 border border-zinc-800 rounded-lg overflow-hidden mb-3">
        <Tile label="Revenue" value={whole(total.revenue)} />
        <Tile label="Costs" value={whole(total.costs)} />
        <Tile label="Net" value={whole(total.net)} colour={netColour(total.net)} />
        <Tile label="Margin" value={pct(total.margin)} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500 mb-8 min-h-5">
        <span>{total.count} {total.count === 1 ? 'course' : 'courses'} counted</span>
        {unfinished > 0 && (
          <label className="flex items-center gap-2 cursor-pointer hover:text-zinc-300">
            <input type="checkbox" checked={withUnfinished} onChange={(e) => setWithUnfinished(e.target.checked)} className="accent-pr-red" />
            Count {unfinished} with unfinished books
          </label>
        )}
      </div>

      {shown.length === 0 && <p className="text-sm text-zinc-500 py-8 text-center">No courses match.</p>}
      {SECTIONS.map((s) => {
        const rows = shown.filter((c) => c.basis === s.basis)
        if (rows.length === 0) return null
        return <Section key={s.basis} title={s.title} hint={s.hint} rows={rows} totals={totalsOf(rows)} />
      })}

      {looseShown.length > 0 && <Loose lines={looseShown} />}
    </>
  )
}

function Tile({ label, value, colour = 'text-white' }: { label: string; value: string; colour?: string }) {
  return (
    <div className="bg-zinc-900 px-4 py-4">
      <p className="text-[11px] uppercase tracking-widest text-zinc-500 mb-1">{label}</p>
      <p className={`text-xl sm:text-2xl font-semibold tabular-nums ${colour}`}>{value}</p>
    </div>
  )
}

// One grid for the heading, every row and the total, so the money lines up.
// On a phone the net stays beside the name and the rest moves inside the row.
const GRID = 'grid grid-cols-[1rem_minmax(0,1fr)_6rem] sm:grid-cols-[1rem_minmax(0,1fr)_6.5rem_6.5rem_6.5rem_3.5rem] gap-x-3 items-center'
const money = 'text-right tabular-nums text-sm'

function Section({ title, hint, rows, totals }: { title: string; hint: string; rows: PnlCourse[]; totals: PnlTotals }) {
  return (
    <section className={`${panel} mb-6`}>
      <div className={panelHead}>
        <h2 className={panelTitle}>{title}</h2>
        <InfoHint text={hint} />
        <span className="text-xs text-zinc-500">{rows.length}</span>
      </div>
      <div className={`${GRID} px-4 py-2 text-[11px] uppercase tracking-widest text-zinc-500 border-b border-zinc-800`}>
        <span /><span>Course</span>
        <span className="hidden sm:block text-right">Revenue</span>
        <span className="hidden sm:block text-right">Costs</span>
        <span className="text-right">Net</span>
        <span className="hidden sm:block text-right">Margin</span>
      </div>
      {rows.map((c) => <CourseRow key={c.id} c={c} />)}
      <div className={`${GRID} px-4 py-3 bg-zinc-900/70 font-semibold`}>
        <span /><span className="text-sm">Total</span>
        <span className={`${money} hidden sm:block`}>{whole(totals.revenue)}</span>
        <span className={`${money} hidden sm:block`}>{whole(totals.costs)}</span>
        <span className={`${money} ${netColour(totals.net)}`}>{whole(totals.net)}</span>
        <span className={`${money} hidden sm:block`}>{pct(totals.margin)}</span>
      </div>
    </section>
  )
}

function CourseRow({ c }: { c: PnlCourse }) {
  const margin = c.revenue > 0 ? c.net / c.revenue : null
  return (
    <details className="group border-b border-zinc-800">
      <summary className={`${GRID} px-4 py-3 cursor-pointer list-none [&::-webkit-details-marker]:hidden hover:bg-zinc-900`}>
        <span className="text-zinc-600 text-xs transition-transform group-open:rotate-90">▶</span>
        <span className="min-w-0">
          <span className="flex items-center gap-2 min-w-0">
            <span className="text-sm font-medium truncate">{c.client ?? c.name}</span>
            <span className={`hidden sm:inline shrink-0 text-[10px] font-bold px-1.5 py-px rounded border uppercase tracking-wide ${COURSE_STATUS_STYLES[c.status] ?? ''}`}>{c.status}</span>
            {c.flags.length > 0 && <span className="shrink-0 h-1.5 w-1.5 rounded-full bg-amber-400" role="img" aria-label="Needs a look" title="Needs a look" />}
          </span>
          <span className="block text-xs text-zinc-500 sm:truncate">
            PR-{c.ref} · {c.client ? `${c.name} · ` : ''}{dates(c)}
            <span className="sm:hidden capitalize"> · {c.status}</span>
          </span>
        </span>
        <span className={`${money} hidden sm:block`}>{whole(c.revenue)}</span>
        <span className={`${money} hidden sm:block`}>{whole(c.costs)}</span>
        <span className={`${money} ${netColour(c.net)}`}>{whole(c.net)}</span>
        <span className={`${money} hidden sm:block text-zinc-400`}>{pct(margin)}</span>
      </summary>
      <div className="px-4 sm:pl-11 pb-5 pt-1 space-y-4">
        {c.flags.length > 0 && (
          <ul className="space-y-1">
            {c.flags.map((f) => <li key={f} className="text-xs text-amber-400/90">{f}</li>)}
          </ul>
        )}
        <Line label="Revenue" note={c.revenueFrom} amount={c.revenue} strong />
        {c.groups.map((g) => <Group key={g.label} g={g} />)}
        <Line label="Costs" amount={c.costs} strong />
        <Line label="Net" amount={c.net} strong colour={netColour(c.net)} />
        {c.booked.length > 0 && (
          <div className="border-t border-zinc-800 pt-4 space-y-4">
            <p className="text-[11px] uppercase tracking-widest text-zinc-500">Booked so far</p>
            {c.booked.map((g) => <Group key={g.label} g={g} />)}
          </div>
        )}
        <Link href={`/portal/${c.id}?open=pricing`} prefetch={false} className="inline-block text-xs text-zinc-400 underline underline-offset-2 hover:text-white">
          Open pricing and actuals
        </Link>
      </div>
    </details>
  )
}

function Group({ g }: { g: PnlGroup }) {
  return (
    <div>
      <Line label={g.label} amount={g.total} />
      {g.lines.filter((l) => l.amount !== 0).map((l, i) => (
        <Line key={i} label={l.label} note={l.note} amount={l.amount} muted />
      ))}
    </div>
  )
}

function Line({ label, note, amount, strong, muted, colour }: {
  label: string; note?: string | null; amount: number; strong?: boolean; muted?: boolean; colour?: string
}) {
  return (
    <div className={`flex items-baseline justify-between gap-4 py-0.5 text-sm ${muted ? 'pl-3 text-zinc-500' : strong ? 'font-medium text-zinc-100' : 'text-zinc-300'}`}>
      <span className="min-w-0">
        {label}
        {note && <span className="ml-2 text-xs font-normal text-zinc-500">{note}</span>}
      </span>
      <span className={`shrink-0 tabular-nums ${colour ?? ''}`}>{fmtMoney(amount)}</span>
    </div>
  )
}

function Loose({ lines }: { lines: LooseExpense[] }) {
  const sum = (ls: LooseExpense[]) => ls.reduce((s, l) => s + l.amount, 0)
  const parts = [
    { title: 'Names no course', lines: lines.filter((l) => !l.overhead) },
    { title: 'Marked overhead', lines: lines.filter((l) => l.overhead) },
  ].filter((p) => p.lines.length > 0)
  return (
    <details className={`${panel} group`}>
      <summary className="px-4 py-3 bg-zinc-900/70 cursor-pointer list-none [&::-webkit-details-marker]:hidden flex items-center gap-3">
        <span className="text-zinc-600 text-xs transition-transform group-open:rotate-90">▶</span>
        <span className={panelTitle}>Expenses on no course</span>
        <span className="text-xs text-zinc-500">not in the totals</span>
        <span className="ml-auto text-sm tabular-nums">{whole(sum(lines))}</span>
      </summary>
      <div className="px-4 sm:pl-11 py-4 space-y-5">
        {parts.map((p) => (
          <div key={p.title}>
            <Line label={p.title} amount={sum(p.lines)} strong />
            {p.lines.map((l, i) => (
              <Line key={i} label={l.label} note={[l.person, l.date].filter(Boolean).join(', ')} amount={l.amount} muted />
            ))}
          </div>
        ))}
      </div>
    </details>
  )
}
