// The profit and loss across courses: what each one contributes, and what
// looks wrong with it.
//
// Actual numbers, and a flag on every line that is not one.
//
// Two things can stand in for a number nobody has entered: the quote, for what
// we will be paid, and the COA, for costs when none at all are entered. Each
// covers its whole side or none of it, because a planned cost beside the real
// one is the same money twice. A gear order whose cost to us is unknown counts
// at what the client pays, so it can never read as free. All three are lines
// of their own, to be put right or left out.

import { round2 } from '@/lib/expenses'
import { matchesCourseSearch } from '@/lib/course-search'

export type PnlKind = 'military' | 'civilian' | 'internal'
export type PnlBasis = 'actual' | 'upcoming' | 'planned' | 'unfinished'

export type PnlLine = { label: string; note: string | null; amount: number; href?: string }
/** `flag` names an open question about the whole group. */
export type PnlGroup = { label: string; total: number; lines: PnlLine[]; flag?: string }

/** Where the money has got to, by the billing page Harken works from.
    `untracked` is an amount typed in the actuals that the page never saw. */
export type PnlInvoice = 'none' | 'sent' | 'invoiced' | 'paid' | 'untracked'
export const INVOICE_STATES: { id: PnlInvoice; label: string }[] = [
  { id: 'none', label: 'Not invoiced' },
  { id: 'sent', label: 'With Harken' },
  { id: 'invoiced', label: 'Invoiced, unpaid' },
  { id: 'paid', label: 'Paid' },
  { id: 'untracked', label: 'Not on billing page' },
]

/** What putting a flag right takes. */
export type PnlFix =
  /** What we invoiced. */
  | { kind: 'invoiced'; suggest: number | null }
  /** A cost the actuals have no line for. */
  | { kind: 'cost'; description: string; accountId: string | null }
  /** Something only another screen can do. */
  | { kind: 'link'; href: string; label: string }

export type PnlFlag = {
  /** Names the fact as well as the question, so a dismissal lapses when the
      fact changes. */
  key: string
  /** The line it is about. */
  label: string
  side: 'revenue' | 'cost'
  /** What it adds to its side for now. Waving the flag off takes it out. */
  amount?: number
  text: string
  fix: PnlFix
  /** The net means nothing until this is answered. */
  blocks: boolean
}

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
  /** Null for work nobody is billed for. */
  invoice: PnlInvoice | null
  revenue: number
  /** Where the revenue figure came from, in words. */
  revenueFrom: string
  costs: number
  net: number
  /** What the costs are made of, for the opened row. */
  groups: PnlGroup[]
  /** Open questions, then the ones already waved off. */
  flags: PnlFlag[]
  dismissed: PnlFlag[]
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

/** Over once its last day has passed. A course mid-run is still upcoming:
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

/** Costs a plan says to expect, by the words people type for them. `never` is
    for a word that means something else on some lines: a ski rental is not a
    car, and shipping gear is not buying it. */
export const EXPECTED_COSTS: { key: string; label: string; words: RegExp; never?: RegExp; categories: string[]; account: string }[] = [
  { key: 'lodging', label: 'Lodging', words: /lodg|hotel|motel|airbnb|\bhouse\b|cabin/i, categories: ['lodging'], account: 'Travel expenses' },
  { key: 'flights', label: 'Flights', words: /flight|air ?fare|\bair\b/i, categories: ['air_fare'], account: 'Travel expenses' },
  { key: 'vehicle', label: 'Vehicle', words: /vehicle|rental car|car rental|\bcar\b|\btruck\b|\bvan\b/i, categories: ['auto_rental', 'personal_auto'], account: 'Travel expenses' },
  { key: 'gear', label: 'Gear purchase', words: /\bgear\b|slam packs/i, never: /ship|rental|travel/i, categories: [], account: 'Materials' },
]

/** Which of those were planned and have nothing in the actuals. */
export function missingCosts(input: {
  planned: { label: string; amount: number }[]
  typed: { description: string | null; amount: number }[]
  expenseCategories: string[]
}) {
  return EXPECTED_COSTS.filter((e) => {
    const says = (text: string | null) => Boolean(text && e.words.test(text) && !e.never?.test(text))
    if (!input.planned.some((p) => p.amount > 0 && says(p.label))) return false
    return !input.typed.some((t) => t.amount !== 0 && says(t.description))
      && !input.expenseCategories.some((c) => e.categories.includes(c))
  })
}

type Option = { title: string; chosen?: boolean; estimate_id?: string | null }

/** The COAs behind what the client took from a quote that offered several.
    Two options taken are two plans to pay for, not one. Options stored before
    they carried an id are matched by name. Null when nothing was picked. */
export function chosenCoas<T extends { id: string; title: string | null }>(options: Option[] | null, coas: T[]): T[] | null {
  const picked = (options ?? []).filter((o) => o.chosen)
  if (picked.length === 0) return null
  const found = picked.map((o) => coas.find((c) => (o.estimate_id ? c.id === o.estimate_id : c.title === o.title)))
  return found.every((c) => c !== undefined) ? found : null
}

/** Where a course's invoices have got to. A resend of the same invoice is the
    same invoice, so whichever copy got furthest speaks for both; past that,
    one unpaid invoice leaves the course unpaid. */
export function invoiceState(
  requests: { status: string; amount: number; quote_number: string | null }[], typed: boolean
): PnlInvoice {
  const RANK = ['pending', 'sent', 'invoiced', 'paid']
  const best = new Map<string, number>()
  for (const r of requests.filter((x) => x.status !== 'cancelled')) {
    const key = `${r.quote_number ?? ''}|${r.amount}`
    best.set(key, Math.max(best.get(key) ?? 0, RANK.indexOf(r.status)))
  }
  if (best.size === 0) return typed ? 'untracked' : 'none'
  const ranks = [...best.values()]
  if (ranks.every((r) => r === 3)) return 'paid'
  return ranks.some((r) => r >= 2) ? 'invoiced' : 'sent'
}

/** What a gear order costs us, split into the part the gear page knows and the
    part it does not, which counts at the client's price until it does. */
export function gearCost(order: { clientTotal: number; costedRevenue: number; cost: number }): { known: number; unknown: number } {
  return { known: order.cost, unknown: Math.max(0, round2(order.clientTotal - order.costedRevenue)) }
}

/** Splits what was found into what is still open and what was waved off, and
    says which pile the course belongs in. */
export function settleFlags(found: PnlFlag[], dismissedKeys: Set<string>, ran: boolean, planned = false): {
  flags: PnlFlag[]; dismissed: PnlFlag[]; basis: PnlBasis
} {
  const flags = found.filter((f) => !dismissedKeys.has(f.key))
  return {
    flags,
    dismissed: found.filter((f) => dismissedKeys.has(f.key)),
    basis: flags.some((f) => f.blocks) ? 'unfinished' : planned ? 'planned' : ran ? 'actual' : 'upcoming',
  }
}

export type PnlTotals = { count: number; revenue: number; costs: number; net: number; margin: number | null }

/** `noCourse` is expense money that belongs to no course, when it is asked for. */
export function totalsOf(courses: Pick<PnlCourse, 'revenue' | 'costs'>[], noCourse = 0): PnlTotals {
  const revenue = round2(courses.reduce((s, c) => s + c.revenue, 0))
  const costs = round2(courses.reduce((s, c) => s + c.costs, noCourse))
  const net = round2(revenue - costs)
  return { count: courses.length, revenue, costs, net, margin: revenue > 0 ? net / revenue : null }
}

/** What can be left out of the totals in one go: a pile of courses, or the
    expenses that belong to none. */
export type PnlSection = PnlBasis | 'loose'
const SECTION_IDS: PnlSection[] = ['actual', 'upcoming', 'planned', 'unfinished', 'loose']

export type PnlFilters = {
  from: string
  to: string
  statuses: string[]
  kinds: PnlKind[]
  sector: string
  invoice: PnlInvoice | ''
  q: string
  /** Whole sections left out of the totals. */
  ignored: PnlSection[]
  /** Courses answered for one at a time, by number, whatever their section
      says. Two lists rather than one that flips the section, so a course that
      changes section keeps the answer it was given. */
  countedRefs: number[]
  ignoredRefs: number[]
}

export const DEFAULT_FILTERS: PnlFilters = {
  from: '',
  to: '',
  statuses: ['confirmed', 'completed'],
  kinds: ['military', 'civilian'],
  sector: '',
  invoice: '',
  q: '',
  ignored: ['unfinished', 'loose'],
  countedRefs: [],
  ignoredRefs: [],
}

/** A course belongs to the day it starts. One with no dates is on the list
    only while no range is asked for. */
export function matchesPnl(c: PnlCourse, f: PnlFilters): boolean {
  if (!f.statuses.includes(c.status) || !f.kinds.includes(c.kind)) return false
  if (f.sector && c.sector !== f.sector) return false
  if (f.invoice && c.invoice !== f.invoice) return false
  if ((f.from || f.to) && !c.startsAt) return false
  if (f.from && c.startsAt! < f.from) return false
  if (f.to && c.startsAt! > f.to) return false
  return matchesCourseSearch(f.q, c.ref, [c.name, c.client])
}

/** Whether a course is in the totals. */
export function isCounted(c: Pick<PnlCourse, 'ref' | 'basis'>, f: PnlFilters): boolean {
  if (f.ignoredRefs.includes(c.ref)) return false
  return f.countedRefs.includes(c.ref) || !f.ignored.includes(c.basis)
}

/** One course in or out, leaving no answer behind when its section agrees. */
export function countCourse(f: PnlFilters, c: Pick<PnlCourse, 'ref' | 'basis'>, on: boolean): PnlFilters {
  const rest = { ...f, countedRefs: f.countedRefs.filter((r) => r !== c.ref), ignoredRefs: f.ignoredRefs.filter((r) => r !== c.ref) }
  if (isCounted(c, rest) === on) return rest
  return on ? { ...rest, countedRefs: [...rest.countedRefs, c.ref] } : { ...rest, ignoredRefs: [...rest.ignoredRefs, c.ref] }
}

/** A whole section in or out, which overrules the courses in it. */
export function countSection(f: PnlFilters, section: PnlSection, refsInIt: number[], on: boolean): PnlFilters {
  return {
    ...f,
    ignored: SECTION_IDS.filter((s) => (s === section ? !on : f.ignored.includes(s))),
    countedRefs: f.countedRefs.filter((r) => !refsInIt.includes(r)),
    ignoredRefs: f.ignoredRefs.filter((r) => !refsInIt.includes(r)),
  }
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
  if (f.invoice) p.set('invoice', f.invoice)
  if (f.q) p.set('q', f.q)
  if (f.ignored.join() !== DEFAULT_FILTERS.ignored.join()) p.set('ignore', f.ignored.join() || 'none')
  if (f.countedRefs.length > 0) p.set('count', f.countedRefs.join())
  if (f.ignoredRefs.length > 0) p.set('skip', f.ignoredRefs.join())
  return p.toString()
}

export function filtersFromQuery(q: Record<string, string | string[] | undefined>, statuses: readonly string[]): PnlFilters {
  const one = (k: string) => (typeof q[k] === 'string' ? (q[k] as string) : '')
  const day = (k: string) => (/^\d{4}-\d{2}-\d{2}$/.test(one(k)) ? one(k) : '')
  const refs = (k: string) => one(k).split(',').filter((n) => /^\d+$/.test(n)).map(Number)
  const kinds: PnlKind[] = ['military', 'civilian', 'internal']
  return {
    from: day('from'),
    to: day('to'),
    statuses: one('status') ? statuses.filter((s) => one('status').split(',').includes(s)) : DEFAULT_FILTERS.statuses,
    kinds: one('kind') ? kinds.filter((k) => one('kind').split(',').includes(k)) : DEFAULT_FILTERS.kinds,
    sector: one('sector'),
    invoice: INVOICE_STATES.find((s) => s.id === one('invoice'))?.id ?? '',
    q: one('q'),
    ignored: one('ignore') ? SECTION_IDS.filter((s) => one('ignore').split(',').includes(s)) : DEFAULT_FILTERS.ignored,
    countedRefs: refs('count'),
    ignoredRefs: refs('skip'),
  }
}
