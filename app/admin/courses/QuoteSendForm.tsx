'use client'

import { useState } from 'react'
import AdminCcPicker from '@/components/AdminCcPicker'
import type { CcCandidate } from '@/lib/contacts'
import { btn } from '@/lib/ui'

/** Sending a quote, with whoever else is being copied on it.
 *
 *  The button used to say "Send to <the client>" whatever was ticked, which
 *  stopped being true the moment a colleague was copied — it read as one
 *  address going to one person while three were about to get it.
 *
 *  It still names the address, because that is the part worth checking before
 *  a quote leaves: a contact often has two on file — the work one and the one
 *  they actually read — and a name would hide which is about to be used. The
 *  copies are counted beside it, so the button describes the whole send.
 *
 *  Outside copies are added one at a time, by name, from a list you have to
 *  open. They used to sit beside the send button as a row of ticked-or-not
 *  addresses, which is a quote one slip away from an organisation that should
 *  not have it — and the slip is likeliest where it costs most, because two
 *  people at one place have addresses that differ in the middle. Copying our
 *  own staff stays a tick: that is the case with nothing to leak.
 */
export default function QuoteSendForm({
  action,
  contactEmail,
  ccOptions,
  adminCcOptions,
  gearQuotes = [],
}: {
  action: (formData: FormData) => Promise<void>
  contactEmail: string
  ccOptions: CcCandidate[]
  adminCcOptions: { id: string; name: string; email: string }[]
  /** Gear quotes on this course that can ride along in the same email. A
      draft is ticked to begin with, since the usual case is sending both
      together; one already sent is offered but left off. */
  gearQuotes?: { id: string; title: string; draft: boolean }[]
}) {
  const [copies, setCopies] = useState(0)
  const [withGear, setWithGear] = useState(gearQuotes.filter((g) => g.draft).length)
  /** Outside addresses chosen for this send. Empty to begin with, always:
      nobody is copied on a price until somebody says so. */
  const [cc, setCc] = useState<CcCandidate[]>([])
  const [picking, setPicking] = useState(false)
  const spare = ccOptions.filter((o) => !cc.some((c) => c.email === o.email))

  // Counted off the form itself rather than from state per checkbox: the
  // colleague picker owns its own inputs, and both kinds of cc are one answer
  // to one question — who else gets this.
  const count = (form: HTMLFormElement) => {
    setCopies(
      form.querySelectorAll('input[name="cc_extra"]').length +
        form.querySelectorAll('input[name="cc_admin"]:checked').length
    )
    setWithGear(form.querySelectorAll('input[name="gear_order"]:checked').length)
  }

  return (
    <form
      action={action}
      onChange={(e) => count(e.currentTarget)}
      className="flex items-center gap-2.5 flex-wrap"
    >
      {gearQuotes.map((g) => (
        <label key={g.id} className="flex items-center gap-1.5 text-xs text-zinc-400 cursor-pointer" title="Put this gear quote's link in the same email, and mark it sent">
          <input type="checkbox" name="gear_order" value={g.id} defaultChecked={g.draft} className="accent-pr-red size-3.5" />
          with {g.title}
        </label>
      ))}
      {cc.map((c) => (
        <span
          key={c.email}
          className="flex items-center gap-1.5 text-xs text-zinc-300 bg-zinc-800 border border-zinc-700 rounded px-2 py-1"
          title={c.email}
        >
          <input type="hidden" name="cc_extra" value={c.email} />
          cc {c.name}
          <button
            type="button"
            title={`Do not copy ${c.name}`}
            onClick={() => {
              setCc((now) => now.filter((x) => x.email !== c.email))
              setCopies((n) => Math.max(0, n - 1))
            }}
            className="text-zinc-500 hover:text-red-400 transition-colors"
          >
            ×
          </button>
        </span>
      ))}
      {spare.length > 0 && (
        picking ? (
          <span className="flex items-center gap-1.5 flex-wrap rounded border border-zinc-700 bg-zinc-900 px-2 py-1">
            {spare.map((o) => (
              <button
                key={o.email}
                type="button"
                title={`Copy ${o.name} at ${o.email}`}
                onClick={() => {
                  setCc((now) => [...now, o])
                  setCopies((n) => n + 1)
                  setPicking(false)
                }}
                className="text-xs text-zinc-300 hover:text-white px-1.5 py-0.5 rounded hover:bg-zinc-800 transition-colors"
              >
                {o.name}
                {o.role === 'billing' && <span className="text-zinc-500"> (billing)</span>}
                <span className="text-zinc-600"> · {o.email}</span>
              </button>
            ))}
            <button
              type="button"
              onClick={() => setPicking(false)}
              className="text-xs text-zinc-600 hover:text-zinc-300 transition-colors"
            >
              Cancel
            </button>
          </span>
        ) : (
          <button
            type="button"
            onClick={() => setPicking(true)}
            title="Copy somebody else on this quote"
            className="text-xs text-zinc-500 hover:text-white transition-colors"
          >
            + cc
          </button>
        )
      )}
      <AdminCcPicker admins={adminCcOptions} />
      <button
        title={
          `Sends the quote${withGear > 0 ? ` and ${withGear === 1 ? 'the gear quote' : `${withGear} gear quotes`}` : ''} to ${contactEmail}` +
          (copies === 0 ? '' : `, copying ${copies} other ${copies === 1 ? 'address' : 'addresses'}`)
        }
        className={btn.primary}
      >
        {withGear > 0 ? 'Send both to' : 'Send to'} {contactEmail}
        {copies > 0 && <span className="text-white/75"> + {copies} cc</span>}
      </button>
    </form>
  )
}
