'use client'

import { useRef, useState } from 'react'

// A task's checkbox, answered on the click rather than when the save lands.
//
// Saving a tick re-renders the whole course page, which takes seconds, and the
// box used to wait for it. The click is held here over what the server last
// said, until the server says the same.

export type Tick = { done: boolean; seq: number; saved: boolean }
export type Ticks = Record<string, Tick>

/** Lets go of the ticks the server has caught up with. A tick still saving is
    kept even when they agree: on a quick tick-untick they agree before either
    save has landed, and the first one's page would flash the wrong answer.
    Returns the same object when there is nothing to drop. */
export function pruneTicks(ticks: Ticks, server: ReadonlyMap<string, boolean>): Ticks {
  const keep = Object.entries(ticks).filter(([id, t]) => {
    if (!t.saved) return true
    const said = server.get(id)
    return said !== undefined && said !== t.done
  })
  return keep.length === Object.keys(ticks).length ? ticks : Object.fromEntries(keep)
}

export function useTicks(
  server: ReadonlyMap<string, boolean>,
  onError: (message: string | null) => void
) {
  const [ticks, setTicks] = useState<Ticks>({})
  const seqRef = useRef(0)

  const live = pruneTicks(ticks, server)
  if (live !== ticks) setTicks(live)

  function tick(id: string, done: boolean, save: () => Promise<void>) {
    const seq = ++seqRef.current
    onError(null)
    setTicks((prev) => ({ ...prev, [id]: { done, seq, saved: false } }))
    // Only the latest click on a task may settle it.
    const settle = (next: Tick | null) =>
      setTicks((prev) => {
        if (prev[id]?.seq !== seq) return prev
        const rest = { ...prev }
        if (next) rest[id] = next
        else delete rest[id]
        return rest
      })
    void (async () => {
      try {
        await save()
        settle({ done, seq, saved: true })
      } catch (e) {
        settle(null)
        onError(`That didn’t save: ${e instanceof Error ? e.message : 'something went wrong'}`)
      }
    })()
  }

  return { isDone: (id: string) => live[id]?.done ?? server.get(id) ?? false, tick }
}
