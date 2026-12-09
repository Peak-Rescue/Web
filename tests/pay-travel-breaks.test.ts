import { describe, it, expect } from 'vitest'
import {
  courseFieldDates,
  courseTravelDates,
  personWorkDays,
  payForPerson,
  payPlan,
  DEFAULT_PAY_SETTINGS,
  NO_TERMS,
  type PayPerson,
} from '@/lib/pay'
import { weekendSpans, strokeOffDays } from '@/lib/courses'

const SETTINGS = DEFAULT_PAY_SETTINGS

// The course that forced this: seven weeks at SOMWTC, Monday to Friday, with
// the instructor on the road every Saturday and Sunday. Mon 07 Jun — Fri 23
// Jul 2027 is 47 calendar days, 35 of them weekdays.
const COURSE = { starts_at: '2027-06-07', ends_at: '2027-07-23', breaks_paid: false }
const WEEKENDS = [
  ['2027-06-12', '2027-06-13'],
  ['2027-06-19', '2027-06-20'],
  ['2027-06-26', '2027-06-27'],
  ['2027-07-03', '2027-07-04'],
  ['2027-07-10', '2027-07-11'],
  ['2027-07-17', '2027-07-18'],
].map(([a, b]) => ({ off_date: a, end_date: b, travel: true }))

const person = (over: Partial<PayPerson> = {}): PayPerson => ({
  id: 'i1',
  profileId: 'p1',
  name: 'Alex Kerr',
  exempt: false,
  paidForDays: true,
  terms: { ...NO_TERMS, fieldHourly: 50 },
  ...over,
})

describe('the breaks the crew travels on', () => {
  it('is every date of a marked break, and nothing from an unmarked one', () => {
    const mixed = [
      { off_date: '2027-06-12', end_date: '2027-06-13', travel: true },
      { off_date: '2027-06-19', end_date: '2027-06-20' },
      { off_date: '2027-06-26', end_date: null, travel: true },
    ]
    expect(courseTravelDates(mixed)).toEqual(['2027-06-12', '2027-06-13', '2027-06-26'])
  })

  it('says nothing about a course whose breaks are all sat through', () => {
    expect(courseTravelDates(WEEKENDS.map((w) => ({ ...w, travel: false })))).toEqual([])
  })

  it('is not a field day, however the course answers the paid question', () => {
    // Paid breaks are otherwise field days — that is what breaks_paid means —
    // but ten hours spent driving is not ten hours of teaching, and billing it
    // as both would pay the day twice at the wrong rate.
    const paid = courseFieldDates({ ...COURSE, breaks_paid: true }, WEEKENDS)
    expect(paid).toHaveLength(35)
    expect(paid).not.toContain('2027-06-12')
    // Unpaid, the breaks were already out: the two agree.
    expect(courseFieldDates(COURSE, WEEKENDS)).toEqual(paid)
  })
})

describe('where a travel day lands', () => {
  const field = courseFieldDates(COURSE, WEEKENDS)
  const travel = courseTravelDates(WEEKENDS)

  it('is on its own date, not bolted onto the ends of the course', () => {
    const days = personWorkDays(field, travel, { ...NO_TERMS }, SETTINGS)
    // 35 field days, the twelve weekend days, and one drive at each end.
    expect(days).toHaveLength(49)
    expect(days.filter((d) => d.kind === 'travel')).toHaveLength(14)
    const dates = days.map((d) => d.date)
    expect(dates.at(0)).toBe('2027-06-06')
    expect(dates.at(-1)).toBe('2027-07-24')
    expect(days.find((d) => d.date === '2027-06-12')?.kind).toBe('travel')
  })

  it('only costs somebody who was there for it', () => {
    // Arriving in week four did not put them on the road in week two.
    const late = personWorkDays(field, travel, { ...NO_TERMS, startsAt: '2027-06-28' }, SETTINGS)
    expect(late.map((d) => d.date)).not.toContain('2027-06-12')
    expect(late.map((d) => d.date)).toContain('2027-07-03')
  })

  it('never counts one date twice', () => {
    // A travel-day count long enough to reach a break somebody also travels
    // on would otherwise pay that date twenty hours.
    const days = personWorkDays(field, travel, { ...NO_TERMS, travelDays: 20 }, SETTINGS)
    expect(new Set(days.map((d) => d.date)).size).toBe(days.length)
  })
})

describe('what seven weeks of weekend travel actually pays', () => {
  const field = courseFieldDates(COURSE, WEEKENDS)
  const travel = courseTravelDates(WEEKENDS)

  it('is every week past forty, because every week is seventy hours', () => {
    const plan = payForPerson(person(), field, travel, SETTINGS)
    expect(plan.hours).toBe(490)
    expect(plan.fieldDays).toBe(35)
    expect(plan.travelDayCount).toBe(14)
    expect(plan.overtimeHours).toBe(210)
    expect(plan.total).toBe(24500)
    expect(plan.weeks).toHaveLength(7)
  })

  it('is $1,700 more than the same days counted from the ends', () => {
    // What the old shape said: fourteen travel days placed seven before the
    // course and seven after, where the shoulder weeks had room under the
    // forty. The hours are identical; only their dates differ.
    const fromCount = payForPerson(
      person({ terms: { ...NO_TERMS, fieldHourly: 50, travelDays: 14 } }),
      field,
      [],
      SETTINGS
    )
    expect(fromCount.hours).toBe(490)
    expect(fromCount.overtimeHours).toBe(130)
    expect(fromCount.total).toBe(22800)
  })

  it('earns an exempt instructor no premium at all', () => {
    const plan = payForPerson(person({ exempt: true }), field, travel, SETTINGS)
    expect(plan.overtimeHours).toBe(0)
    // 350 field hours at $50 and 140 travel hours at $20.
    expect(plan.total).toBe(20300)
  })

  it("counts the course's travel in what it says it assumed", () => {
    const plan = payPlan([person()], field, travel, SETTINGS)
    expect(plan?.assumptions).toContain('35 field days and 14 travel days')
  })
})

describe('the weekends of a course, worked out rather than painted', () => {
  it('is one break per weekend, strictly inside the window', () => {
    const spans = weekendSpans('2027-06-07', '2027-07-23', true)
    expect(spans).toHaveLength(6)
    expect(spans[0]).toEqual({ from: '2027-06-12', to: '2027-06-13', travel: true })
    expect(spans.at(-1)).toEqual({ from: '2027-07-17', to: '2027-07-18', travel: true })
  })

  it("keeps a course's own first and last day, whatever day of the week it is", () => {
    // Starts on a Saturday: that Saturday is day one, so the weekend is only
    // the Sunday. An off-day on the first day of a course is a course whose
    // dates are wrong.
    const spans = weekendSpans('2027-06-05', '2027-06-20')
    expect(spans).toEqual([
      { from: '2027-06-06', to: '2027-06-06' },
      { from: '2027-06-12', to: '2027-06-13' },
      // And ends on a Sunday, so the last weekend is only its Saturday.
      { from: '2027-06-19', to: '2027-06-19' },
    ])
    expect(spans.flatMap((s) => [s.from, s.to])).not.toContain('2027-06-05')
    expect(spans.flatMap((s) => [s.from, s.to])).not.toContain('2027-06-20')
  })

  it('has no weekends to find in a working week', () => {
    expect(weekendSpans('2027-06-07', '2027-06-11')).toEqual([])
  })
})

describe('a stroke over a break the crew travels on', () => {
  it('keeps the answer when it swallows one', () => {
    const spans = [{ from: '2027-06-12', to: '2027-06-13', travel: true }]
    expect(strokeOffDays(spans, '2027-06-14', '2027-06-14', true)).toEqual([
      { from: '2027-06-12', to: '2027-06-14', travel: true },
    ])
  })

  it('keeps it on both halves when a day is rubbed out of the middle', () => {
    const spans = [{ from: '2027-06-12', to: '2027-06-16', travel: true }]
    expect(strokeOffDays(spans, '2027-06-14', '2027-06-14', false)).toEqual([
      { from: '2027-06-12', to: '2027-06-13', travel: true },
      { from: '2027-06-15', to: '2027-06-16', travel: true },
    ])
  })
})
