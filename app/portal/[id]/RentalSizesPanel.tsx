'use client'

// The staff side of the rental sizes ask: who has given theirs, the table to
// copy into the shop's booking site, and the email to the ones who haven't.
// The letter is shown in full before it goes, and nothing sends without the
// second click.

import { useState, useTransition } from 'react'
import InfoHint from '@/components/InfoHint'
import { abilityLabel, bookingTally, BOOT_CHOICES, formatHeight, rentsAnything, SKI_CHOICES, type CourseRentalPerson } from '@/lib/rental-sizes'
import { sendRentalSizeAsk, setAsksRentalSizes, setRentalPlan, setRentalStatusLink } from './rental-actions'

function sinceAsked(iso: string | null): string {
  if (!iso) return 'not asked'
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)
  if (days <= 0) return 'asked today'
  if (days === 1) return 'asked yesterday'
  return `asked ${days} days ago`
}

function plainDob(d: string): string {
  const [y, m, day] = d.split('-')
  return `${m}/${day}/${y}`
}

const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`

/** One answer in the table. Shows the pick at once and puts it back if the
    save fails; plain text for anyone who can't change it. */
function PlanCell({
  label,
  value,
  options,
  canEdit,
  save,
}: {
  label: string
  value: string
  options: { value: string; label: string }[]
  canEdit: boolean
  save: (v: string) => Promise<void>
}) {
  const [picked, setPicked] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [, startTransition] = useTransition()
  const shown = picked ?? value
  if (!canEdit) return <>{options.find((o) => o.value === value)?.label ?? value}</>
  return (
    <>
      <select
        aria-label={label}
        value={shown}
        disabled={picked !== null}
        onChange={(e) => {
          const v = e.target.value
          setPicked(v)
          setError(null)
          startTransition(async () => {
            try { await save(v) }
            catch (err) { setError(err instanceof Error ? err.message : 'Could not save that') }
            setPicked(null)
          })
        }}
        className="bg-zinc-950 border border-zinc-800 hover:border-zinc-600 rounded px-1.5 py-1 text-xs text-zinc-200 focus:outline-none focus:border-zinc-500 disabled:opacity-60"
      >
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      {error && <span className="block mt-1 text-[11px] text-red-400">{error}</span>}
    </>
  )
}

export default function RentalSizesPanel({
  instanceId,
  on,
  people,
  courseDays,
  preview,
  statusUrl,
  canEdit,
}: {
  instanceId: string
  on: boolean
  people: CourseRentalPerson[]
  /** How many days the course runs, 0 when it has no dates. */
  courseDays: number
  preview: { subject: string; text: string } | null
  /** The organizer's names-only page, when a link to it is live. */
  statusUrl: string | null
  canEdit: boolean
}) {
  const [pending, startTransition] = useTransition()
  const [confirming, setConfirming] = useState(false)
  const [result, setResult] = useState<string | null>(null)
  const [subject, setSubject] = useState(preview?.subject ?? '')
  const [text, setText] = useState(preview?.text ?? '')
  const [copied, setCopied] = useState(false)
  const [linkError, setLinkError] = useState<string | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())

  if (!on) {
    if (!canEdit) return null
    return (
      <button
        type="button"
        disabled={pending}
        onClick={() => startTransition(() => setAsksRentalSizes(instanceId, true))}
        className="text-xs text-zinc-400 hover:text-zinc-200 underline disabled:opacity-50 transition-colors"
      >
        Ask students for ski rental sizes
      </button>
    )
  }

  const done = people.filter((p) => p.sizes)
  const missing = people.filter((p) => !p.sizes)
  const tally = bookingTally(done.map((p) => p.sizes!), courseDays)
  const neverAsked = missing.filter((p) => !p.lastAskedAt)
  const sendable = missing.filter((p) => p.email && picked.has(p.enrollmentId))

  // People added since the last send are the usual reason to open this, so
  // they start ticked and everyone already asked starts unticked.
  function openWindow() {
    setPicked(new Set((neverAsked.length > 0 ? neverAsked : missing).map((p) => p.enrollmentId)))
    setResult(null)
    setConfirming(true)
  }

  function setLink(on: boolean) {
    setLinkError(null)
    startTransition(async () => {
      try {
        await setRentalStatusLink(instanceId, on)
      } catch (e) {
        setLinkError(e instanceof Error ? e.message : 'Could not update the link')
      }
    })
  }

  async function copyLink() {
    if (!statusUrl) return
    try {
      await navigator.clipboard.writeText(statusUrl)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setLinkError('Could not copy — select the link and copy it by hand')
    }
  }

  function toggle(id: string) {
    setPicked((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function send() {
    startTransition(async () => {
      try {
        const { sent, failed, noEmail } = await sendRentalSizeAsk(instanceId, { subject, text }, sendable.map((p) => p.enrollmentId))
        setResult([
          `Sent to ${sent}`,
          failed ? `${failed} failed` : '',
          noEmail ? `${noEmail} with no email on file` : '',
        ].filter(Boolean).join(' · '))
      } catch (e) {
        setResult(e instanceof Error ? e.message : 'Send failed')
      }
      setConfirming(false)
    })
  }

  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-3 border-b border-zinc-800">
        <p className="text-sm text-zinc-200">
          {done.length} of {people.length} in
          {done.length > 0 && (
            <span className="text-zinc-500">
              {' '}· {tally.skis} renting skis · {tally.rentBoots} renting boots, {tally.buyBoots} buying
              {tally.byDays.length > 0 && <> · {tally.byDays.map((d) => `${d.people} for ${days(d.days)}`).join(', ')}</>}
            </span>
          )}
        </p>
        <div className="ml-auto flex items-center gap-3">
          {result && <span className="text-xs text-zinc-400">{result}</span>}
          {canEdit && missing.length > 0 && (
            <button
              type="button"
              onClick={openWindow}
              className="text-xs px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 rounded transition-colors"
            >
              {neverAsked.length > 0 && neverAsked.length < missing.length
                ? `Email the ${neverAsked.length} not yet asked`
                : `Email the ${missing.length} who haven’t`}
            </button>
          )}
          {canEdit && (
            <button
              type="button"
              disabled={pending}
              onClick={() => startTransition(() => setAsksRentalSizes(instanceId, false))}
              className="text-[11px] text-zinc-500 hover:text-zinc-300 disabled:opacity-50 transition-colors"
            >
              Stop asking
            </button>
          )}
        </div>
      </div>

      {people.length === 0 ? (
        <p className="px-4 py-3 text-xs text-zinc-500">Nobody is enrolled yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="text-zinc-500 text-left">
              <tr>
                {['Name', 'Height', 'Weight', 'Born', 'Shoe', 'Skier type', 'Skis', 'Boots', 'Days', 'Note'].map((h) => (
                  <th key={h} className="px-3 py-2 font-normal whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800 text-zinc-300">
              {people.map((p) => (
                <tr key={p.enrollmentId}>
                  <td className="px-3 py-2 whitespace-nowrap text-zinc-200">{p.name}</td>
                  {p.sizes ? (
                    <>
                      <td className="px-3 py-2 whitespace-nowrap">{formatHeight(p.sizes.heightIn)}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{p.sizes.weightLb} lb</td>
                      <td className="px-3 py-2 whitespace-nowrap">{plainDob(p.sizes.dateOfBirth)}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{p.sizes.shoeSize}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{abilityLabel(p.sizes.skiAbility)}</td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <PlanCell
                          label={`Skis for ${p.name}`}
                          value={p.sizes.skis}
                          options={SKI_CHOICES.map((c) => ({ value: c.value, label: c.short }))}
                          canEdit={canEdit}
                          save={(v) => setRentalPlan(instanceId, p.enrollmentId, { skis: v })}
                        />
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <PlanCell
                          label={`Boots for ${p.name}`}
                          value={p.sizes.boots}
                          options={BOOT_CHOICES.map((c) => ({ value: c.value, label: c.short }))}
                          canEdit={canEdit}
                          save={(v) => setRentalPlan(instanceId, p.enrollmentId, { boots: v })}
                        />
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        {!rentsAnything(p.sizes) ? <span className="text-zinc-600">—</span> : (
                          <PlanCell
                            label={`Days for ${p.name}`}
                            value={p.sizes.rentalDays && p.sizes.rentalDays !== courseDays ? String(p.sizes.rentalDays) : ''}
                            options={[
                              ...Array.from({ length: Math.max(courseDays - 1, p.sizes.rentalDays ?? 0) }, (_, i) => i + 1)
                                .filter((n) => n !== courseDays)
                                .map((n) => ({ value: String(n), label: days(n) })),
                              { value: '', label: courseDays ? days(courseDays) : 'Whole course' },
                            ]}
                            canEdit={canEdit}
                            save={(v) => setRentalPlan(instanceId, p.enrollmentId, { rentalDays: v ? Number(v) : null })}
                          />
                        )}
                      </td>
                      <td className="px-3 py-2 text-zinc-400">{p.sizes.note}</td>
                    </>
                  ) : (
                    <td colSpan={9} className="px-3 py-2 text-amber-300/80">
                      Not in yet <span className="text-zinc-500">· {sinceAsked(p.lastAskedAt)}</span>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {canEdit && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 border-t border-zinc-800 text-xs text-zinc-400">
          <span className="flex items-center gap-1.5">
            Organizer’s status link
            <InfoHint text="A live page for whoever is chasing the group. Shows names and who is in, never measurements. No login, and it stops working a week after the course." />
          </span>
          {statusUrl ? (
            <>
              <code className="flex-1 min-w-0 truncate text-[11px] text-zinc-500 select-all">{statusUrl}</code>
              <button
                type="button"
                onClick={copyLink}
                className="px-2 py-1 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 rounded text-[11px] transition-colors"
              >
                {copied ? 'Copied' : 'Copy'}
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={() => setLink(false)}
                className="text-[11px] text-zinc-500 hover:text-red-400 disabled:opacity-50 transition-colors"
              >
                Turn off
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={pending}
              onClick={() => setLink(true)}
              className="underline hover:text-zinc-200 disabled:opacity-50 transition-colors"
            >
              Create link
            </button>
          )}
          {linkError && <span className="text-red-400">{linkError}</span>}
        </div>
      )}

      {confirming && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={() => !pending && setConfirming(false)}
        >
          <div
            className="w-full max-w-2xl max-h-[85vh] overflow-y-auto bg-zinc-900 border border-zinc-700 rounded-lg p-6 text-left"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-lg font-semibold mb-1">Email for rental sizes</h2>
            <p className="text-xs text-zinc-500 mb-4">Only the ticked people get it. Anyone not asked yet starts ticked; tick the others to nudge them again.</p>
            <ul className="mb-5 divide-y divide-zinc-800 border border-zinc-800 rounded">
              {missing.map((p) => (
                <li key={p.enrollmentId}>
                  <label className={`flex items-center gap-3 px-3 py-2 ${p.email ? 'cursor-pointer' : 'opacity-50'}`}>
                    <input
                      type="checkbox"
                      checked={Boolean(p.email) && picked.has(p.enrollmentId)}
                      disabled={!p.email || pending}
                      onChange={() => toggle(p.enrollmentId)}
                      className="accent-pr-red"
                    />
                    <span className="min-w-0">
                      <span className="block text-sm text-zinc-200">{p.name}</span>
                      <span className="block text-[11px] text-zinc-500">
                        {p.email || 'no email on file'} · {sinceAsked(p.lastAskedAt)}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            {preview && (
              <div className="mb-5">
                <p className="text-xs text-zinc-400 mb-1">The letter — {'{first name}'} becomes each person’s own first name</p>
                <label className="block text-[11px] text-zinc-500 mb-1">Subject</label>
                <input
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  className="w-full mb-3 px-3 py-2 text-sm bg-zinc-950 border border-zinc-800 rounded text-zinc-200 focus:outline-none focus:border-zinc-600"
                />
                <label className="block text-[11px] text-zinc-500 mb-1">Message</label>
                <textarea
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  rows={10}
                  className="w-full px-3 py-2 text-xs leading-relaxed bg-zinc-950 border border-zinc-800 rounded text-zinc-200 focus:outline-none focus:border-zinc-600"
                />
                {preview.text !== text && (
                  <button
                    type="button"
                    onClick={() => { setSubject(preview.subject); setText(preview.text) }}
                    className="mt-1 text-[11px] text-zinc-500 hover:text-zinc-300 underline"
                  >
                    Back to the original
                  </button>
                )}
                {!text.includes(`/portal/${instanceId}`) && (
                  <p className="mt-1 text-[11px] text-amber-300/80">The link to the course is gone — they won’t have a way in.</p>
                )}
              </div>
            )}
            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirming(false)}
                disabled={pending}
                className="text-sm text-zinc-400 hover:text-zinc-200 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={send}
                disabled={pending || sendable.length === 0 || !subject.trim() || !text.trim()}
                className="px-4 py-2 bg-pr-red hover:bg-pr-red-dark disabled:opacity-50 text-white rounded text-sm font-medium transition-colors"
              >
                {pending ? 'Sending…' : `Send to ${sendable.length}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
