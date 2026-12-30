import { describe, expect, it } from 'vitest'
import { completePastCourses } from '@/lib/course-completion'

describe('completing past courses', () => {
  const fake = (result: { data: { id: string }[] | null; error: { message: string } | null }) => {
    const calls: unknown[][] = []
    const q: Record<string, unknown> = {}
    for (const m of ['from', 'update', 'eq', 'or']) q[m] = (...a: unknown[]) => { calls.push([m, ...a]); return q }
    q.select = async () => result
    return { admin: q as never, calls }
  }
  it('touches only confirmed courses whose last day has passed', async () => {
    const { admin, calls } = fake({ data: [{ id: 'a' }, { id: 'b' }], error: null })
    expect(await completePastCourses(admin, '2026-12-30')).toEqual({ completed: 2 })
    expect(calls).toEqual([
      ['from', 'course_instances'],
      ['update', { status: 'completed' }],
      ['eq', 'status', 'confirmed'],
      ['or', 'ends_at.lt.2026-12-30,and(ends_at.is.null,starts_at.lt.2026-12-30)'],
    ])
  })
  it('says so when the write fails', async () => {
    await expect(completePastCourses(fake({ data: null, error: { message: 'no' } }).admin, '2026-12-30')).rejects.toThrow('no')
  })
})
