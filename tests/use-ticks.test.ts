import { describe, it, expect } from 'vitest'
import { pruneTicks } from '@/components/useTicks'

const server = (o: Record<string, boolean>) => new Map(Object.entries(o))

describe('pruneTicks', () => {
  it('holds a saved tick until the server says the same, then lets go', () => {
    const t = { a: { done: true, seq: 1, saved: true } }
    expect(pruneTicks(t, server({ a: false }))).toBe(t)
    expect(pruneTicks(t, server({ a: true }))).toEqual({})
  })

  it('keeps one still saving even when they agree, so tick-untick does not flash', () => {
    const t = { a: { done: false, seq: 2, saved: false } }
    expect(pruneTicks(t, server({ a: false }))).toBe(t)
  })

  it('drops a saved tick whose task has left the list', () => {
    expect(pruneTicks({ a: { done: true, seq: 1, saved: true } }, server({}))).toEqual({})
  })
})
