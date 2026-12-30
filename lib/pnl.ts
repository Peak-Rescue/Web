// The profit and loss across courses: which number each course contributes,
// and what the pile adds up to.
//
// A course that has run contributes its actuals. One that has not contributes
// a forecast, because its actuals are empty or half-booked and would read as
// free money or a dead loss. The two are never summed without also being shown
// apart, and a course whose books are unfinished is left out of the sums
// unless somebody asks for it.
//
// Pure, so the page can refilter in the browser without asking the server.

import { round2 } from '@/lib/expenses'

export type PnlKind = 'military' | 'civilian' | 'internal'
export type PnlBasis = 'actual' | 'forecast' | 'unfinished'

export type PnlLine = { label: string; note: string | null; amount: number }
export type PnlGroup = { label: string; total: number; lines: PnlLine[] }

export type PnlCourse = {
  id: string
  ref: number
  name: string
  client: string | null
  sector: string | null
  kind: PnlKind
  status: string
  startsAt: string | null
  endsAt: string | null
  basis: PnlBasis
  revenue: number
  /** Where the revenue figure came from, in words. */
  revenueFrom: string
  costs: number
  net: number
  /** What the costs are made of, for the opened row. */
  groups: PnlGroup[]
  /** On a forecast: what is already booked against it. */
  booked: PnlGroup[]
  flags: string[]
}

/** The client's sector decides. The course's own category only answers when
    the sector does not, because "tactical" covers SWAT teams as well as the
    military and a MARSOC course can be booked under another heading. */
export function pnlKind(c: {
  internal: boolean | null
  category: string | null
  sector: string | null
}): PnlKind {
  if (c.internal) return 'internal'
  if (c.sector && /\bPJs?\b|special ops|military/i.test(c.sector)) return 'military'
  if (c.sector && /law enforcement/i.test(c.sector)) return 'civilian'
  return c.category === 'tactical' ? 'military' : 'civilian'
}

/** Over once its last day has passed. A course mid-run is still a forecast:
    most of its costs have not landed. */
export function hasRun(c: { status: string; startsAt: string | null; endsAt: string | null }, today: string): boolean {
  if (c.status === 'completed') return true
  const end = c.endsAt ?? c.startsAt
  return Boolean(end && end < today)
}

/** What was billed, and whether one invoice seems to have been asked for
    twice. Two requests for the same amount against the same quote are a resend
    far more often than they are two invoices, so they count once and say so. */
export function billedTotal(
  requests: { status: string; amount: number; quote_number: string | null }[]
): { total: number; count: number; repeated: boolean } {
  const live = requests.filter((r) => r.status !== 'cancelled')
  const seen = new Map<string, number>()
  for (const r of live) seen.set(`${r.quote_number ?? ''}|${r.amount}`, r.amount)
  return {
    total: round2([...seen.values()].reduce((s, n) => s + n, 0)),
    count: seen.size,
    repeated: seen.size < live.length,
  }
}

/** Money that looks claimed twice on one course: the same person and the same
    amount on two different reports. Within one report it is usually real (two
    checked bags), so only a repeat across reports counts. */
export function repeatedExpenses(
  lines: { personName: string | null; amount: number; reportId: string }[]
): { total: number; people: string[] } {
  const groups = new Map<string, Map<string, number>>()
  for (const l of lines) {
    if (!l.personName || l.amount <= 0) continue
    const key = `${l.personName}|${l.amount}`
    const byReport = groups.get(key) ?? new Map<string, number>()
    byReport.set(l.reportId, (byReport.get(l.reportId) ?? 0) + 1)
    groups.set(key, byReport)
  }
  let total = 0
  const people = new Set<string>()
  for (const [key, byReport] of groups) {
    if (byReport.size < 2) continue
    const cut = key.lastIndexOf('|')
    const counts = [...byReport.values()]
    const extra = counts.reduce((s, n) => s + n, 0) - Math.max(...counts)
    total += extra * Number(key.slice(cut + 1))
    people.add(key.slice(0, cut))
  }
  return { total: round2(total), people: [...people] }
}

/** What an upcoming course will cost: the plan or what is already booked,
    whichever is larger, for the crew and for everything else separately. So an
    overrun shows the moment it is booked, and a plan half spent does not read
    as a saving. */
export function forecastCosts(input: {
  plannedCrew: number
  plannedOther: number
  bookedCrew: number
  bookedOther: number
}): { crew: number; other: number; total: number } {
  const crew = Math.max(input.plannedCrew, input.bookedCrew)
  const other = Math.max(input.plannedOther, input.bookedOther)
  return { crew: round2(crew), other: round2(other), total: round2(crew + other) }
}

export type PnlTotals = { count: number; revenue: number; costs: number; net: number; margin: number | null }

export function totalsOf(courses: Pick<PnlCourse, 'revenue' | 'costs'>[]): PnlTotals {
  const revenue = round2(courses.reduce((s, c) => s + c.revenue, 0))
  const costs = round2(courses.reduce((s, c) => s + c.costs, 0))
  const net = round2(revenue - costs)
  return { count: courses.length, revenue, costs, net, margin: revenue > 0 ? net / revenue : null }
}

export type PnlFilters = {
  from: string
  to: string
  statuses: string[]
  kinds: PnlKind[]
  sector: string
  q: string
}

export const DEFAULT_FILTERS: PnlFilters = {
  from: '',
  to: '',
  statuses: ['confirmed', 'completed'],
  kinds: ['military', 'civilian'],
  sector: '',
  q: '',
}

/** A course belongs to the day it starts. One with no dates is on the list
    only while no range is asked for. */
export function matchesPnl(c: PnlCourse, f: PnlFilters): boolean {
  if (!f.statuses.includes(c.status) || !f.kinds.includes(c.kind)) return false
  if (f.sector && c.sector !== f.sector) return false
  if ((f.from || f.to) && !c.startsAt) return false
  if (f.from && c.startsAt! < f.from) return false
  if (f.to && c.startsAt! > f.to) return false
  const words = f.q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const hay = `pr-${c.ref} ${c.name} ${c.client ?? ''}`.toLowerCase()
  return words.every((w) => hay.includes(w))
}

/** Filters live in the address, so a view survives opening a course and coming
    back, and can be sent to the other reader. Only what differs is written. */
export function filtersToQuery(f: PnlFilters): string {
  const p = new URLSearchParams()
  if (f.from) p.set('from', f.from)
  if (f.to) p.set('to', f.to)
  if (f.statuses.join() !== DEFAULT_FILTERS.statuses.join()) p.set('status', f.statuses.join() || 'none')
  if (f.kinds.join() !== DEFAULT_FILTERS.kinds.join()) p.set('kind', f.kinds.join() || 'none')
  if (f.sector) p.set('sector', f.sector)
  if (f.q) p.set('q', f.q)
  return p.toString()
}

export function filtersFromQuery(q: Record<string, string | string[] | undefined>, statuses: readonly string[]): PnlFilters {
  const one = (k: string) => (typeof q[k] === 'string' ? (q[k] as string) : '')
  const day = (k: string) => (/^\d{4}-\d{2}-\d{2}$/.test(one(k)) ? one(k) : '')
  const kinds: PnlKind[] = ['military', 'civilian', 'internal']
  return {
    from: day('from'),
    to: day('to'),
    statuses: one('status') ? statuses.filter((s) => one('status').split(',').includes(s)) : DEFAULT_FILTERS.statuses,
    kinds: one('kind') ? kinds.filter((k) => one('kind').split(',').includes(k)) : DEFAULT_FILTERS.kinds,
    sector: one('sector'),
    q: one('q'),
  }
}
