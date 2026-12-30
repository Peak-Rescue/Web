'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import type { PnlCourse, PnlFlag } from '@/lib/pnl'
import { fmtMoney } from '@/lib/expenses'
import { btn } from '@/lib/ui'
import { addCost, correctCost, dismissFlag, enterInvoiced, restoreFlag } from './actions'

/** What has been left out or waved off, each a click from coming back. */
export function Dismissed({ course }: { course: PnlCourse }) {
  if (course.dismissed.length === 0) return null
  return (
    <details>
      <summary className="cursor-pointer text-xs text-zinc-500 hover:text-zinc-300">
        {course.dismissed.length} omitted or dismissed
      </summary>
      <div className="mt-2 space-y-2">
        {course.dismissed.map((f) => <DismissedRow key={f.key} courseId={course.id} flag={f} />)}
      </div>
    </details>
  )
}

/** One write at a time, with whatever went wrong said beside the thing that
    was being fixed. */
function useSave() {
  const [error, setError] = useState<string | null>(null)
  const [busy, start] = useTransition()
  const save = (act: () => Promise<{ error: string | null }>) =>
    start(async () => {
      setError(null)
      try {
        const result = await act()
        if (result.error) setError(result.error)
      } catch {
        setError('That did not save. Reload the page and try again.')
      }
    })
  return { busy, error, save }
}

/** A line we are not sure of: what it counts at for now, why it is in doubt,
    and the way to put it right, in the place the number would sit. */
export function FlagLine({ courseId, flag, amount: standing }: { courseId: string; flag: PnlFlag; amount?: number }) {
  const { fix } = flag
  const { busy, error, save } = useSave()
  const [amount, setAmount] = useState(
    fix.kind === 'invoiced' && fix.suggest ? String(fix.suggest) : fix.kind === 'costLine' ? String(fix.amount) : ''
  )
  const submit = () => {
    if (fix.kind === 'invoiced') save(() => enterInvoiced(courseId, amount))
    if (fix.kind === 'cost') save(() => addCost(courseId, fix.description, fix.accountId, amount))
    if (fix.kind === 'costLine') save(() => correctCost(courseId, fix.id, amount))
  }
  const shown = standing ?? flag.amount
  const what = fix.kind === 'invoiced' ? 'Amount invoiced' : fix.kind === 'cost' ? `${fix.description}, what we paid` : 'What we paid'

  return (
    <div className="border border-amber-900/60 bg-amber-950/20 rounded px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex-1 min-w-[14rem]">
          {fix.kind === 'link' ? (
            <Link href={fix.href} prefetch={false} className="text-sm text-zinc-100 underline underline-offset-2 decoration-zinc-600 hover:decoration-white">{flag.label}</Link>
          ) : (
            <p className="text-sm text-zinc-100">{flag.label}</p>
          )}
          <p className="text-xs text-amber-300/90 mt-0.5">{flag.text}</p>
        </div>
        <div className="flex items-center gap-2">
          {fix.kind === 'link' ? (
            <Link href={fix.href} prefetch={false} className={btn.secondary}>{fix.label}</Link>
          ) : (
            <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); submit() }}>
              <span className="relative">
                <span className="absolute left-2 top-1/2 -translate-y-1/2 text-xs text-zinc-500">$</span>
                <input
                  aria-label={what} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)}
                  className="w-28 bg-zinc-900 border border-zinc-700 rounded pl-5 pr-2 py-1.5 text-xs tabular-nums text-zinc-100 focus:outline-none focus:border-zinc-500"
                />
              </span>
              <button type="submit" disabled={busy || !amount.trim()} className={btn.secondary}>
                {fix.kind === 'cost' ? 'Add cost' : 'Save'}
              </button>
            </form>
          )}
          <button type="button" disabled={busy} onClick={() => save(() => dismissFlag(courseId, flag.key))} className={btn.quiet}>
            {flag.amount ? 'Omit' : 'Dismiss'}
          </button>
        </div>
        {shown !== undefined && <span className="text-sm tabular-nums text-amber-200 ml-auto">{fmtMoney(shown)}</span>}
      </div>
      {error && <p role="alert" className="text-xs text-pr-red-light mt-1.5">{error}</p>}
    </div>
  )
}

function DismissedRow({ courseId, flag }: { courseId: string; flag: PnlFlag }) {
  const { busy, error, save } = useSave()
  return (
    <div className="flex items-baseline gap-3 text-xs text-zinc-500">
      <span className="flex-1">{error ?? `${flag.label}${flag.amount ? `, ${fmtMoney(flag.amount)}` : ''}: ${flag.text}`}</span>
      <button type="button" disabled={busy} onClick={() => save(() => restoreFlag(courseId, flag.key))} className={btn.quiet}>
        {flag.amount ? 'Put back' : 'Bring back'}
      </button>
    </div>
  )
}
