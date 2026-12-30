import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { canSeePnl } from '@/lib/pnl-access'
import {
  DEFAULT_FILTERS, billedTotal, filtersFromQuery, filtersToQuery, forecastCosts, hasRun, matchesPnl, pnlKind,
  repeatedExpenses, totalsOf, type PnlCourse,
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
  it('forecasts the plan until a booking passes it', () => {
    expect(forecastCosts({ plannedCrew: 100, plannedOther: 500, bookedCrew: 0, bookedOther: 200 }).total).toBe(600)
    expect(forecastCosts({ plannedCrew: 100, plannedOther: 500, bookedCrew: 0, bookedOther: 700 }).total).toBe(800)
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
  it('survives a trip through the address', () => {
    const read = (f: typeof DEFAULT_FILTERS) => filtersFromQuery(Object.fromEntries(new URLSearchParams(filtersToQuery(f))), COURSE_STATUSES)
    const f = { from: '2026-01-01', to: '2026-12-31', statuses: ['tentative'], kinds: ['military' as const], sector: 'PJs', q: 'sts' }
    expect(read(f)).toEqual(f)
    expect(read(DEFAULT_FILTERS)).toEqual(DEFAULT_FILTERS)
    expect(read({ ...DEFAULT_FILTERS, statuses: [], kinds: [] })).toEqual({ ...DEFAULT_FILTERS, statuses: [], kinds: [] })
  })
})
