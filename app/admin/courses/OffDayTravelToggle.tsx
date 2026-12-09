'use client'

import { useState, useTransition } from 'react'
import { setOffDayTravel } from './actions'
import InfoHint from '@/components/InfoHint'

/** Whether the crew travels on one break.
 *
 *  A chip rather than a checkbox in a row of checkboxes: on most courses no
 *  break is a travel break, and a column of empty boxes down the list of
 *  breaks would be asking a question nobody has, about every weekend, forever.
 *  Off, it is a quiet outline; on, it says Travel in the colour the rest of the
 *  page uses for money.
 *
 *  Optimistic, because it is one boolean and the list it sits in rerenders from
 *  the server a moment later — waiting for that round trip would make a chip
 *  you pressed look like a chip you missed. */
export default function OffDayTravelToggle({
  instanceId,
  offDayId,
  travel,
}: {
  instanceId: string
  offDayId: string
  travel: boolean
}) {
  const [on, setOn] = useState(travel)
  const [pending, start] = useTransition()
  const [error, setError] = useState(false)

  function flip() {
    const next = !on
    setOn(next)
    setError(false)
    start(async () => {
      try {
        await setOffDayTravel(instanceId, offDayId, next)
      } catch {
        setOn(!next)
        setError(true)
      }
    })
  }

  return (
    <span className="flex items-center gap-1">
      <button
        type="button"
        onClick={flip}
        aria-pressed={on}
        title={
          on
            ? 'The crew travels on this break — its days are paid travel days'
            : 'Mark this break as one the crew travels on'
        }
        className={`px-1.5 py-0.5 rounded text-[10px] font-medium border transition-colors ${
          on
            ? 'bg-amber-500/15 border-amber-500/40 text-amber-300 hover:bg-amber-500/25'
            : 'border-zinc-700 text-zinc-600 hover:text-zinc-400 hover:border-zinc-600'
        }${pending ? ' opacity-60' : ''}`}
      >
        Travel
      </button>
      {on && (
        <InfoHint
          below
          text="Paid travel days on these dates, counted in the week they fall in — which is what decides whether their hours are straight time or overtime. They stop being field days."
        />
      )}
      {error && <span className="text-[10px] text-pr-red-light">didn&apos;t save</span>}
    </span>
  )
}
