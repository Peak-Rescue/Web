// The ask for sizes and a mailing address: who is missing them, what we would
// write, and the two ways this ends.
//
// It is built to retire. Everybody fills theirs in, the count reaches zero and
// the button leaves the page — that is the good ending, and it is why there is
// no permanent "email the crew" tool here. The other ending is a holdout who
// never answers, who would otherwise keep a button on screen forever; "Don't
// ask" is that decision written down, and takes them out of the count too.
//
// Opening the panel is the first press and sending is the second, so the list
// of names and the letter itself are what sits between the click and seventeen
// inboxes, rather than a count and a promise.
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
  /** Everybody with a blank size or address, exempt people already excluded. */
  count: number
  /** Everybody still being asked, this month's sends included. The panel
      shows all of them, because writing somebody off is a thing you do
      between sends. */
  all: KitGapPerson[]
  /** The ones we have stopped asking — listed so it can be undone here. */
  exempt: KitGapPerson[]
  /** Of those, the ones not already asked this month — who a send reaches. */
  due: KitGapPerson[]
  /** Most recent ask across the group, ISO. Null = never asked. */
  lastAskedAt: string | null
  /** The letter as the first person on the list would receive it. */
  preview: { subject: string; text: string } | null
  send: () => Promise<{ sent: number; skipped: number; failed: number }>
  setExempt: (profileId: string, exempt: boolean) => Promise<void>
}

function askedOn(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

export default function KitGapButton({ count, all, exempt, due, lastAskedAt, preview, send, setExempt }: Props) {
  const [open, setOpen] = useState(false)
  const [result, setResult] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  // Gone for good only when there is nothing left to chase and nobody being
  // skipped. While somebody is written off the line stays, because that is the
  // only way back from the decision.
  if (count === 0 && exempt.length === 0) return null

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

  // Nobody is due — everybody on the list already heard from us this month.
  // The line still opens the panel: seeing who is outstanding, and writing
  // somebody off, are exactly what you want between sends.
  const nothingDue = due.length === 0

  return (
    <>
      <div className="flex flex-col items-end gap-0.5">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={nothingDue
            ? 'text-xs text-zinc-500 hover:text-zinc-300 transition-colors'
            : 'px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-200 rounded text-xs font-medium transition-colors'}
        >
          {count === 0
            ? `${exempt.length} not asked for sizes`
            : nothingDue
            ? `${count} missing sizes · ${asked ?? 'not asked yet'}`
            : due.length === count
              ? `Ask ${count} for sizes & address`
              : `Ask ${due.length} more for sizes & address`}
        </button>
        {asked && !nothingDue ? <span className="text-[11px] text-zinc-500">{`Last ${asked}`}</span> : null}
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
              {count === 0
                ? 'Sizes & address'
                : nothingDue
                ? `${count} still missing sizes & address`
                : `Ask ${due.length} for sizes & address`}
            </h2>
            <p className="text-xs text-zinc-500 mb-4">
              {count === 0
                ? 'Everybody we are asking has filled theirs in.'
                : nothingDue
                ? 'Everybody here was already asked this month, so there is nothing to send until it turns over. Write anyone off who is never going to answer.'
                : 'Each letter lists only that person\u2019s own blanks. Anyone already asked this month is left out.'}
            </p>

            {count > 0 ? (
            <ul className="mb-5 divide-y divide-zinc-800 border border-zinc-800 rounded">
              {(nothingDue ? all : due).map(p => (
                <li key={p.profileId} className="flex items-center justify-between gap-3 px-3 py-2">
                  <div className="min-w-0">
                    <p className="text-sm text-zinc-200 truncate">{p.name}</p>
                    <p className="text-[11px] text-zinc-500 truncate">
                      {`${p.email} · missing ${p.missing.length} of 7`}
                      {p.lastAskedAt ? ` · last ${askedOn(p.lastAskedAt)}` : ''}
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

            {preview && !nothingDue ? (
              <div className="mb-5">
                <p className="text-xs text-zinc-400 mb-1">
                  {`What ${due[0]?.name.split(' ')[0] ?? 'the first person'} receives:`}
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
                {nothingDue ? 'Close' : 'Cancel'}
              </button>
              {nothingDue ? null : (
                <button
                  type="button"
                  onClick={fire}
                  disabled={pending}
                  className="px-4 py-2 bg-pr-red hover:bg-pr-red-dark disabled:opacity-50 text-white rounded text-sm font-medium transition-colors"
                >
                  {pending ? 'Sending…' : `Send to ${due.length}`}
                </button>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
}
