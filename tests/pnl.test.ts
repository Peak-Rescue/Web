import { chosenCoas, seedCoas } from '@/lib/billing-handoff'
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { canSeePnl } from '@/lib/pnl-access'
import {
  DEFAULT_FILTERS, billedTotal, filtersFromQuery, filtersToQuery, hasRun, matchesPnl, missingCosts, countCourse, countSection, gearCost, invoiceState, isCounted, pnlKind,
  repeatedExpenses, settleFlags, statusNow, totalsOf, type PnlCourse,
} from '@/lib/pnl'
import { COURSE_STATUSES } from '@/lib/course-status'

const NADAV = '6c55ff58-5e8f-4631-a73d-37d42c7cceef'

describe('who may open it', () => {
  it('is two admins, not every admin', () => {
    expect(canSeePnl(NADAV, 'admin')).toBe(true)
    expect(canSeePnl('1a974d42-f2ab-4b56-9ad0-01a938a1ced9', 'admin')).toBe(false)
    expect(canSeePnl(NADAV, 'instructor')).toBe(false)
    expect(canSeePnl(undefined, 'admin')).toBe(false)
  })
  it('is checked by the page before anything is read', () => {
    const page = readFileSync('app/admin/pnl/page.tsx', 'utf8')
    expect(page.indexOf('if (!canSeePnl(')).toBeGreaterThan(0)
    expect(page.indexOf('if (!canSeePnl(')).toBeLessThan(page.indexOf('loadPnl(admin'))
  })
})

describe('fixing a flag', () => {
  it('asks who is writing in every action', () => {
    const src = readFileSync('app/admin/pnl/actions.ts', 'utf8')
    const bodies = src.split('export async function ').slice(1)
    expect(bodies.length).toBe(4)
    for (const b of bodies) expect(b.split('\n')[1], b.split('(')[0]).toContain('await reader()')
  })
})

describe('military or civilian', () => {
  it('lets the sector outrank the category', () => {
    expect(pnlKind({ internal: false, category: 'specialty', sector: 'Special ops and other military' })).toBe('military')
    expect(pnlKind({ internal: false, category: 'tactical', sector: 'PJs' })).toBe('military')
    expect(pnlKind({ internal: false, category: 'tactical', sector: 'Law enforcement' })).toBe('civilian')
    expect(pnlKind({ internal: false, category: 'tactical', sector: null })).toBe('military')
    expect(pnlKind({ internal: true, category: 'tactical', sector: 'PJs' })).toBe('internal')
  })
})

describe('the numbers', () => {
  it('treats a course mid-run as still ahead', () => {
    const c = { status: 'confirmed', startsAt: '2026-06-01', endsAt: '2026-06-05' }
    expect(hasRun(c, '2026-06-05')).toBe(false)
    expect(hasRun(c, '2026-06-06')).toBe(true)
  })
  it('counts a resent request once and two invoices twice', () => {
    const r = (amount: number, status = 'invoiced') => ({ status, amount, quote_number: 'PR-1-Q1' })
    expect(billedTotal([r(100), r(100)])).toEqual({ total: 100, count: 1, repeated: true })
    expect(billedTotal([r(100), r(50), r(900, 'cancelled')])).toEqual({ total: 150, count: 2, repeated: false })
  })
  it('spots one receipt on two reports, not two bags on one', () => {
    const l = (reportId: string, amount: number) => ({ personName: 'A', amount, reportId })
    expect(repeatedExpenses([l('r1', 50), l('r1', 50)]).total).toBe(0)
    expect(repeatedExpenses([l('r1', 50), l('r2', 50), l('r2', 7)])).toEqual({ total: 50, people: ['A'] })
  })
  it('asks about a planned cost only when nothing like it is there', () => {
    const planned = [{ label: 'Lodging', amount: 900 }, { label: 'Vehicle rental', amount: 700 }, { label: 'Flights', amount: 0 }]
    const keys = (typed: { description: string; amount: number }[], expenseCategories: string[] = []) =>
      missingCosts({ planned, typed, expenseCategories }).map((m) => m.key)
    expect(keys([])).toEqual(['lodging', 'vehicle'])
    expect(keys([{ description: 'House', amount: 800 }, { description: 'Ski rentals', amount: 5602 }])).toEqual(['vehicle'])
    expect(keys([{ description: 'hotel', amount: 0 }], ['auto_rental'])).toEqual(['lodging'])
  })
  it('does not take shipping gear for buying it', () => {
    const gear = (description: string) => missingCosts({ planned: [{ label: 'Gear for Team', amount: 1 }], typed: [{ description, amount: 5 }], expenseCategories: [] }).length
    expect(gear('Gear shipping')).toBe(1)
    expect(gear('Gear Total')).toBe(0)
  })
  it('counts a course once its blocking flags are answered', () => {
    const flag = (key: string, blocks: boolean) => ({ key, blocks, label: key, side: 'cost' as const, text: key, fix: { kind: 'invoiced' as const, suggest: null } })
    const found = [flag('invoice', true), flag('lodging', false)]
    expect(settleFlags(found, new Set(), true).basis).toBe('unfinished')
    const settled = settleFlags(found, new Set(['invoice']), true)
    expect(settled.basis).toBe('actual')
    expect(settled.flags.map((f) => f.key)).toEqual(['lodging'])
    expect(settled.dismissed.map((f) => f.key)).toEqual(['invoice'])
    expect(settleFlags([], new Set(), false).basis).toBe('upcoming')
    expect(settleFlags([], new Set(), false, true).basis).toBe('planned')
  })
  it('takes expenses on no course off the net only when given them', () => {
    const course = [{ revenue: 1000, costs: 400 }]
    expect(totalsOf(course)).toMatchObject({ count: 1, costs: 400, net: 600 })
    expect(totalsOf(course, 100.5)).toMatchObject({ count: 1, revenue: 1000, costs: 500.5, net: 499.5 })
  })
  it('calls a confirmed course completed once its last day has passed', () => {
    const on = (status: string, startsAt: string | null, endsAt: string | null) => statusNow({ status, startsAt, endsAt }, '2026-12-30')
    expect(on('confirmed', '2026-12-28', '2026-12-29')).toBe('completed')
    expect(on('confirmed', '2026-12-28', '2026-12-30')).toBe('confirmed')
    expect(on('confirmed', null, null)).toBe('confirmed')
    expect(on('tentative', '2026-12-01', '2026-12-02')).toBe('tentative')
    expect(on('cancelled', '2026-12-01', '2026-12-02')).toBe('cancelled')
  })
  it('reads how far the invoices have got', () => {
    const r = (status: string, amount = 100, quote_number: string | null = 'PR-0001-Q1') => ({ status, amount, quote_number })
    expect(invoiceState([], false)).toBe('none')
    expect(invoiceState([], true)).toBe('untracked')
    expect(invoiceState([r('cancelled')], false)).toBe('none')
    expect(invoiceState([r('sent')], true)).toBe('sent')
    expect(invoiceState([r('invoiced')], true)).toBe('invoiced')
    expect(invoiceState([r('paid'), r('invoiced')], true)).toBe('paid')
    expect(invoiceState([r('paid'), r('invoiced', 50)], true)).toBe('invoiced')
    expect(invoiceState([r('paid'), r('sent', 50)], true)).toBe('invoiced')
  })
  it('plans for every option the client took', () => {
    const coas = [{ id: 'a', title: 'Jackson' }, { id: 'b', title: 'Tucson' }, { id: 'c', title: 'Swift water' }]
    expect(chosenCoas(null, coas)).toBeNull()
    expect(chosenCoas([{ title: 'Jackson' }], coas)).toBeNull()
    expect(chosenCoas([{ title: 'Swift water', chosen: true }, { title: 'Jackson', chosen: true }, { title: 'Tucson', chosen: false }], coas)?.map((c) => c.id)).toEqual(['c', 'a'])
    expect(chosenCoas([{ title: 'Renamed', chosen: true, estimate_id: 'b' }], coas)?.map((c) => c.id)).toEqual(['b'])
    expect(chosenCoas([{ title: 'Jackson', chosen: true }, { title: 'Gone', chosen: true }], coas)).toBeNull()
    const both = [{ title: 'Swift water', chosen: true }, { title: 'Jackson', chosen: true }]
    expect(seedCoas(coas, { estimate_id: null, options: both }, null).map((c) => c.id)).toEqual(['c', 'a'])
    expect(seedCoas(coas, { estimate_id: 'b' }, null).map((c) => c.id)).toEqual(['b'])
    expect(seedCoas(coas, null, null).map((c) => c.id)).toEqual(['a'])
    expect(seedCoas([], null, null)).toEqual([])
  })
  it('counts gear at the client price only where our cost is unknown', () => {
    expect(gearCost({ clientTotal: 1000, costedRevenue: 0, cost: 0 })).toEqual({ known: 0, unknown: 1000 })
    expect(gearCost({ clientTotal: 1000, costedRevenue: 400, cost: 250 })).toEqual({ known: 250, unknown: 600 })
    expect(gearCost({ clientTotal: 1000, costedRevenue: 1000, cost: 700 })).toEqual({ known: 700, unknown: 0 })
  })
  it('has no margin on no revenue', () => {
    expect(totalsOf([{ revenue: 0, costs: 10 }]).margin).toBeNull()
  })
})

describe('filters', () => {
  const c = { ref: 13, name: 'Canyon', client: '24 STS', sector: 'PJs', kind: 'military', status: 'confirmed', startsAt: '2026-09-14' } as PnlCourse
  it('files a course under its first day', () => {
    expect(matchesPnl(c, { ...DEFAULT_FILTERS, from: '2026-09-14', to: '2026-09-14' })).toBe(true)
    expect(matchesPnl(c, { ...DEFAULT_FILTERS, from: '2026-09-15' })).toBe(false)
    expect(matchesPnl({ ...c, startsAt: null }, DEFAULT_FILTERS)).toBe(true)
    expect(matchesPnl({ ...c, startsAt: null }, { ...DEFAULT_FILTERS, to: '2030-01-01' })).toBe(false)
  })
  it('leaves out a section or a course, and brings either back', () => {
    const done = { ref: 1, basis: 'actual' as const }, bare = { ref: 2, basis: 'unfinished' as const }
    expect([isCounted(done, DEFAULT_FILTERS), isCounted(bare, DEFAULT_FILTERS)]).toEqual([true, false])
    const one = countCourse(countCourse(DEFAULT_FILTERS, done, false), bare, true)
    expect([isCounted(done, one), isCounted(bare, one)]).toEqual([false, true])
    expect(countCourse(countCourse(one, done, true), bare, false)).toEqual(DEFAULT_FILTERS)
    const all = countSection(one, 'actual', [1], true)
    expect([isCounted(done, all), isCounted(bare, all)]).toEqual([true, true])
    expect(countSection(all, 'unfinished', [2], false)).toEqual(DEFAULT_FILTERS)
    // Its own answer follows a course into another section.
    expect(isCounted({ ref: 2, basis: 'actual' }, one)).toBe(true)
  })
  it('survives a trip through the address', () => {
    const read = (f: typeof DEFAULT_FILTERS) => filtersFromQuery(Object.fromEntries(new URLSearchParams(filtersToQuery(f))), COURSE_STATUSES)
    const f = { from: '2026-01-01', to: '2026-12-31', statuses: ['tentative'], kinds: ['military' as const], sector: 'PJs', invoice: 'paid' as const, q: 'sts', ignored: ['planned' as const], countedRefs: [12], ignoredRefs: [131, 7] }
    expect(read(f)).toEqual(f)
    expect(read(DEFAULT_FILTERS)).toEqual(DEFAULT_FILTERS)
    expect(read({ ...DEFAULT_FILTERS, statuses: [], kinds: [], ignored: [] })).toEqual({ ...DEFAULT_FILTERS, statuses: [], kinds: [], ignored: [] })
  })
})
