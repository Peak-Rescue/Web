import { describe, it, expect } from 'vitest'
import { courseNumberIn, courseRef, matchesCourseSearch } from '@/lib/course-search'

const gold = (q: string) => matchesCourseSearch(q, 71, ['Helicopter Operations', '24 STS – Gold Team', 'Oahu, HI'])

describe('finding a course by its number', () => {
  it('takes the number however it is typed', () => {
    for (const q of ['PR-71', 'pr-0071', 'PR 71', 'pr71', '#71', '71', '0071', ' PR-0071-Q2 ']) expect(gold(q), q).toBe(true)
  })
  it('means exactly that course', () => {
    for (const q of ['PR-7', 'PR-171', 'pr 1', '#710']) expect(gold(q), q).toBe(false)
  })
  it('still matches words, alone or beside the number', () => {
    for (const q of ['gold', 'oahu helicopter', 'pr-71 gold', '']) expect(gold(q), q).toBe(true)
    expect(gold('pr-71 tahoe')).toBe(false)
  })
  it('survives a course with no client or place', () => {
    expect(matchesCourseSearch('pr-151', 151, ['Urban Mobility', null, undefined])).toBe(true)
  })
  it('knows a number from words', () => {
    for (const q of ['PR-18', 'pr 18', '#18', '18', 'PR-0018-Q1']) expect(courseNumberIn(q), q).toBe(18)
    for (const q of ['', 'pr-', '24 sts', 'gold']) expect(courseNumberIn(q), q).toBeNull()
  })
  it('is written one way', () => expect(courseRef(71)).toBe('PR-0071'))
})
