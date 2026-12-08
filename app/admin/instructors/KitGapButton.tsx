// "17 people have no sizes on file" — and the button that writes to them.
//
// Three things it has to answer, because the next admin along has none of the
// context the last one had:
//
//   1. how many are missing something
//   2. when we last asked
//   3. how many of them a click would actually reach right now
//
// (3) is the one worth the code. A send claims each person for the month, so
// an ask that went out this morning means this afternoon's click mails nobody
// — and a button reading "Ask 17" that quietly sends zero is worse than no
// button at all. When nobody is due, there is nothing to press: the line just
// says what we know and when we asked.
//
// The send itself still takes two presses, because it reaches every one of
// those inboxes at once and there is no unsending it.
'use client'

import { useState, useTransition } from 'react'

type Props = {
  /** Everybody with a blank size or address. */
  count: number
  /** Of those, the ones not already asked this month. */
  dueNow: number
  /** Most recent ask across the whole group, ISO. Null = never asked. */
  lastAskedAt: string | null
  send: () => Promise<{ sent: number; skipped: number; failed: number }>
}

function askedOn(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

export default function KitGapButton({ count, dueNow, lastAskedAt, send }: Props) {
  const [armed, setArmed] = useState(false)
  const [result, setResult] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  if (count === 0) return null

  const asked = lastAskedAt ? `asked ${askedOn(lastAskedAt)}` : null

  function fire() {
    startTransition(async () => {
      try {
        const { sent, skipped, failed } = await send()
        setResult(
          [
            `Sent to ${sent}`,
            skipped ? `${skipped} already asked this month` : '',
            failed ? `${failed} failed` : '',
          ].filter(Boolean).join(' · '),
        )
      } catch (e) {
        setResult(e instanceof Error ? e.message : 'Send failed')
      }
      setArmed(false)
    })
  }

  if (result) return <p className="text-xs text-zinc-400">{result}</p>

  // Everybody already heard from us this month. Nothing to press until the
  // month turns over or somebody new turns up missing something.
  if (dueNow === 0) {
    return (
      <p className="text-xs text-zinc-500">
        {`${count} missing sizes · ${asked ?? 'not asked yet'}`}
      </p>
    )
  }

  if (armed) {
    return (
      <div className="flex items-center gap-2">
        <span className="text-xs text-amber-300">{`Email ${dueNow}?`}</span>
        <button
          type="button"
          onClick={fire}
          disabled={pending}
          className="px-3 py-1.5 bg-pr-red hover:bg-pr-red-dark disabled:opacity-50 text-white rounded text-xs font-medium transition-colors"
        >
          {pending ? 'Sending…' : 'Yes, send'}
        </button>
        <button
          type="button"
          onClick={() => setArmed(false)}
          className="text-xs text-zinc-500 hover:text-zinc-300 transition-colors"
        >
          Cancel
        </button>
      </div>
    )
  }

  return (
    <div className="flex flex-col items-end gap-0.5">
      <button
        type="button"
        onClick={() => setArmed(true)}
        className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-200 rounded text-xs font-medium transition-colors"
      >
        {dueNow === count
          ? `Ask ${count} for sizes & address`
          : `Ask ${dueNow} more for sizes & address`}
      </button>
      {asked ? <span className="text-[11px] text-zinc-500">{`Last ${asked}`}</span> : null}
    </div>
  )
}
