'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import type { PnlCourse, PnlFlag } from '@/lib/pnl'
import { btn } from '@/lib/ui'
import { addCost, correctCost, dismissFlag, enterInvoiced, restoreFlag } from './actions'

export default function Flags({ course }: { course: PnlCourse }) {
  if (course.flags.length === 0 && course.dismissed.length === 0) return null
  return (
    <div className="space-y-2">
      {course.flags.map((f) => <Flag key={f.key} courseId={course.id} flag={f} />)}
      {course.dismissed.length > 0 && (
        <details>
          <summary className="cursor-pointer text-xs text-zinc-500 hover:text-zinc-300">
            {course.dismissed.length} dismissed
          </summary>
          <div className="mt-2 space-y-2">
            {course.dismissed.map((f) => <Dismissed key={f.key} courseId={course.id} flag={f} />)}
          </div>
        </details>
      )}
    </div>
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

function Flag({ courseId, flag }: { courseId: string; flag: PnlFlag }) {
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
  const what = fix.kind === 'invoiced' ? 'Amount invoiced' : fix.kind === 'cost' ? `${fix.description}, what we paid` : 'What we paid'

  return (
    <div className="border border-amber-900/60 bg-amber-950/20 rounded px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p className="text-xs text-amber-300/90 flex-1 min-w-[14rem]">{flag.text}</p>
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
            Dismiss
          </button>
        </div>
      </div>
      {error && <p role="alert" className="text-xs text-pr-red-light mt-1.5">{error}</p>}
    </div>
  )
}

function Dismissed({ courseId, flag }: { courseId: string; flag: PnlFlag }) {
  const { busy, error, save } = useSave()
  return (
    <div className="flex items-baseline gap-3 text-xs text-zinc-500">
      <span className="flex-1">{error ?? flag.text}</span>
      <button type="button" disabled={busy} onClick={() => save(() => restoreFlag(courseId, flag.key))} className={btn.quiet}>
        Bring back
      </button>
    </div>
  )
}
