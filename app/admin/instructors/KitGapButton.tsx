// "N people have no sizes on file" — and the button that writes to all of them.
//
// Two steps on purpose. The click reaches seventeen inboxes at once and there
// is no unsending it, so the first press only arms the second, which says the
// number out loud.
'use client'

import { useState, useTransition } from 'react'

type Props = {
  count: number
  send: () => Promise<{ sent: number; skipped: number; failed: number }>
}

export default function KitGapButton({ count, send }: Props) {
  const [armed, setArmed] = useState(false)
  const [result, setResult] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  if (count === 0) return null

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

  return (
    <div className="flex flex-col items-end gap-1">
      {result ? (
        <p className="text-xs text-zinc-400">{result}</p>
      ) : armed ? (
        <div className="flex items-center gap-2">
          <span className="text-xs text-amber-300">{`Email all ${count}?`}</span>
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
      ) : (
        <button
          type="button"
          onClick={() => setArmed(true)}
          className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-200 rounded text-xs font-medium transition-colors"
        >
          {`Ask ${count} for sizes & address`}
        </button>
      )}
    </div>
  )
}
