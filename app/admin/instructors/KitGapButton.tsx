// The ask for sizes and a mailing address: who is missing them, when each of
// them last heard from us, what the letter says, and the two ways this ends.
//
// It is built to retire. Everybody fills theirs in, the count reaches zero and
// the line leaves the page — that is the good ending, and it is why there is
// no standing "email the crew" tool here. The other ending is a holdout who
// never answers; "Don't ask" is that decision written down, reversible under
// "Not asking", and it lets the count reach zero anyway.
//
// Nothing rations the sending. When to ask again is a judgement about what is
// coming — an order going in next week is worth a second ask on Thursday, and
// nothing else is worth one for months — and the app cannot make it. What it
// can do is put the date each person was last asked in front of whoever is
// about to click, which is what stops the accidental re-send that a cooling-off
// period was really for.
'use client'

import { useState, useTransition } from 'react'

export type KitGapPerson = {
  profileId: string
  name: string
  email: string
  missing: string[]
  lastAskedAt: string | null
}

type Props = {
  /** Everybody with a blank we are still asking about. */
  all: KitGapPerson[]
  /** The ones we have stopped asking — listed so it can be undone here. */
  exempt: KitGapPerson[]
  /** The letter as the first person on the list would receive it. */
  preview: { subject: string; text: string } | null
  send: () => Promise<{ sent: number; failed: number }>
  setExempt: (profileId: string, exempt: boolean) => Promise<void>
}

function askedOn(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

/** "today", "3 days ago", "Nov 2" — close dates read better as distances, and
    distance is the thing you are judging when you decide whether to ask again. */
function sinceAsked(iso: string | null): string {
  if (!iso) return 'never asked'
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)
  if (days <= 0) return 'asked today'
  if (days === 1) return 'asked yesterday'
  if (days < 30) return `asked ${days} days ago`
  return `asked ${askedOn(iso)}`
}

export default function KitGapButton({ all, exempt, preview, send, setExempt }: Props) {
  const [open, setOpen] = useState(false)
  const [result, setResult] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  const count = all.length

  // Gone for good only when there is nothing left to chase and nobody being
  // skipped. While somebody is written off the line stays, because that is the
  // only way back from the decision.
  if (count === 0 && exempt.length === 0) return null

  const lastAsked = all
    .map(p => p.lastAskedAt)
    .filter((d): d is string => Boolean(d))
    .sort()
    .at(-1) ?? null

  function fire() {
    startTransition(async () => {
      try {
        const { sent, failed } = await send()
        setResult([`Sent to ${sent}`, failed ? `${failed} failed` : ''].filter(Boolean).join(' · '))
      } catch (e) {
        setResult(e instanceof Error ? e.message : 'Send failed')
      }
      setOpen(false)
    })
  }

  function setAsking(profileId: string, asking: boolean) {
    startTransition(async () => {
      try {
        await setExempt(profileId, !asking)
      } catch (e) {
        setResult(e instanceof Error ? e.message : 'Could not update')
      }
    })
  }

  if (result) return <p className="text-xs text-zinc-400">{result}</p>

  return (
    <>
      {/* The last-asked note hangs below the row rather than sitting in it:
          in the flow it made this button a two-line block and knocked it out
          of line with the others. */}
      <div className="relative">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={count === 0
            ? 'text-xs text-zinc-500 hover:text-zinc-300 transition-colors'
            : 'text-xs px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 rounded transition-colors'}
        >
          {count === 0
            ? `${exempt.length} not asked for sizes`
            : `Ask ${count} for sizes & address`}
        </button>
        {count > 0 && lastAsked
          ? (
            <span className="absolute top-full right-0 mt-1 whitespace-nowrap text-[11px] text-zinc-500">
              {`Last ${sinceAsked(lastAsked)}`}
            </span>
          )
          : null}
      </div>

      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={() => !pending && setOpen(false)}
        >
          <div
            className="w-full max-w-2xl max-h-[85vh] overflow-y-auto bg-zinc-900 border border-zinc-700 rounded-lg p-6 text-left"
            onClick={e => e.stopPropagation()}
          >
            <h2 className="text-lg font-semibold mb-1">
              {count === 0 ? 'Sizes & address' : `Ask ${count} for sizes & address`}
            </h2>
            <p className="text-xs text-zinc-500 mb-4">
              {count === 0
                ? 'Everybody we are asking has filled theirs in.'
                : 'Each letter lists only that person’s own blanks. Send whenever it is worth asking again — the date beside each name is when they last heard from us.'}
            </p>

            {count > 0 ? (
              <ul className="mb-5 divide-y divide-zinc-800 border border-zinc-800 rounded">
                {all.map(p => (
                  <li key={p.profileId} className="flex items-center justify-between gap-3 px-3 py-2">
                    <div className="min-w-0">
                      <p className="text-sm text-zinc-200 truncate">{p.name}</p>
                      <p className="text-[11px] text-zinc-500 truncate">
                        {`${p.email} · missing ${p.missing.length} of 7 · ${sinceAsked(p.lastAskedAt)}`}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAsking(p.profileId, false)}
                      disabled={pending}
                      className="shrink-0 text-[11px] text-zinc-500 hover:text-red-400 disabled:opacity-50 transition-colors"
                    >
                      Don&rsquo;t ask
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}

            {exempt.length > 0 ? (
              <div className="mb-5">
                <p className="text-xs text-zinc-500 mb-1">{`Not asking (${exempt.length})`}</p>
                <ul className="divide-y divide-zinc-800 border border-zinc-800 rounded">
                  {exempt.map(p => (
                    <li key={p.profileId} className="flex items-center justify-between gap-3 px-3 py-2">
                      <div className="min-w-0">
                        <p className="text-sm text-zinc-500 truncate">{p.name}</p>
                        <p className="text-[11px] text-zinc-600 truncate">
                          {`${p.email} · missing ${p.missing.length} of 7`}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setAsking(p.profileId, true)}
                        disabled={pending}
                        className="shrink-0 text-[11px] text-zinc-500 hover:text-zinc-200 disabled:opacity-50 transition-colors"
                      >
                        Ask again
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {preview && count > 0 ? (
              <div className="mb-5">
                <p className="text-xs text-zinc-400 mb-1">Example letter</p>
                <p className="text-[11px] text-zinc-500 mb-2">
                  Each one is addressed to its reader and lists only that person&rsquo;s own blanks.
                </p>
                <p className="text-xs text-zinc-300 mb-2">{`Subject: ${preview.subject}`}</p>
                <pre className="text-[11px] leading-relaxed text-zinc-400 bg-zinc-950 border border-zinc-800 rounded p-3 whitespace-pre-wrap">
                  {preview.text}
                </pre>
              </div>
            ) : null}

            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setOpen(false)}
                disabled={pending}
                className="text-xs text-zinc-500 hover:text-zinc-300 disabled:opacity-50 transition-colors"
              >
                {count === 0 ? 'Close' : 'Cancel'}
              </button>
              {count > 0 ? (
                <button
                  type="button"
                  onClick={fire}
                  disabled={pending}
                  className="px-4 py-2 bg-pr-red hover:bg-pr-red-dark disabled:opacity-50 text-white rounded text-sm font-medium transition-colors"
                >
                  {pending ? 'Sending…' : `Send to ${count}`}
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
}
