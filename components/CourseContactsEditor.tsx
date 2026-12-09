'use client'

import { Fragment, useEffect, useRef, useState } from 'react'
import type { CoursePOC } from '@/lib/contacts'
import TrashIcon from '@/components/TrashIcon'
import FileContactCard from '@/components/FileContactCard'
import { placeContactsFor } from '@/app/admin/courses/resource-actions'

const inputCls =
  'w-full bg-zinc-800 border border-zinc-700 rounded px-3 py-2 text-sm focus:outline-none focus:border-zinc-500'
const miniBtnCls =
  'px-1.5 text-xs leading-5 text-zinc-500 hover:text-white border border-zinc-700 hover:border-zinc-500 rounded transition-colors shrink-0'
const removeBtnCls =
  'px-1.5 text-xs leading-5 text-zinc-500 hover:text-red-400 border border-zinc-700 hover:border-red-400 rounded transition-colors shrink-0'

function ListField({
  label,
  type,
  values,
  onEdit,
  onAdd,
  onRemove,
}: {
  label: string
  type: string
  values: string[]
  onEdit: (idx: number, value: string) => void
  onAdd: () => void
  onRemove: (idx: number) => void
}) {
  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <label className="block text-xs text-zinc-400">{label}</label>
        <button type="button" title={`Add another ${label.toLowerCase()}`} onClick={onAdd} className={miniBtnCls}>
          +
        </button>
      </div>
      <div className="space-y-2">
        {values.map((v, j) => (
          <div key={j} className="flex items-center gap-1.5">
            <input type={type} value={v} onChange={(e) => onEdit(j, e.target.value)} className={inputCls} />
            {j > 0 && (
              <button type="button" title={`Remove this ${label.toLowerCase()}`} onClick={() => onRemove(j)} className={removeBtnCls}>
                <TrashIcon />
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

// The billing contact is named, not numbered: "POC 3" tells you where someone
// sits in a list, which is the one thing about them that does not matter.
// Numbering counts only the ordinary POCs, so removing the billing row never
// renumbers the people above it.
function labelFor(pocs: CoursePOC[], i: number) {
  if (pocs[i].role === 'billing') return 'Billing contact'
  const nth = pocs.slice(0, i).filter((p) => p.role !== 'billing').length
  return nth === 0 ? 'Point of contact' : `POC ${nth + 1}`
}

// Editable POC list for a course form. Renders one POC (name/phone/email) by
// default; "+" buttons reveal extra phone/email lines or a whole extra POC.
//
// One of them can be the billing contact — the person invoiced, who is
// usually not the person who booked. It is the same row with a different
// label, so marking a POC you already typed is a click rather than a retype.
// "+ Billing" hides itself once there is one, which is the whole of the "if
// different" condition: the button is only there while it can still be true.
// State is serialized into a hidden contacts_json input, so it works in both
// the plain create form and AutoSaveForm (typing bubbles input events; line
// removals dispatch one manually so the auto-save notices).
// The client's people: who booked the course, who is invoiced, who to ring
// about the people coming. Not the ranger district — that is a fact about
// where the course is, and it lives in its own list for the same reason a
// quote must never be addressed to a landowner.
export default function CourseContactsEditor({
  initial,
  instanceId,
  onSave,
  hideBilling = false,
  knownTitles = {},
}: {
  initial: CoursePOC[]
  /** For a page with no form around it: called with the list whenever it has
      changed, as focus leaves a field or a row goes. */
  onSave?: (contacts: CoursePOC[]) => void
  /** Who gets invoiced is a question for a course, not for a gear list. */
  hideBilling?: boolean
  /** Absent while the course is still being created: there is nothing to
      file a person against until it exists. */
  instanceId?: string
  /** Job titles for the people already on this list, by record, read off the
      library by whoever rendered the page. A title is a fact about the
      person, so it is looked up rather than stored: see CoursePOC. */
  knownTitles?: Record<string, string>
}) {
  const [pocs, setPocs] = useState<CoursePOC[]>(() =>
    (initial.length ? initial : [{ name: '', phones: [], emails: [] }]).map((p) => ({
      name: p.name,
      phones: p.phones.length ? p.phones : [''],
      emails: p.emails.length ? p.emails : [''],
      // Carried, or a saved billing contact reloads as "POC 2" and the next
      // auto-save writes it back untagged. The record they came from goes the
      // same way, for the same reason.
      ...(p.role ? { role: p.role } : {}),
      ...(p.contact_id ? { contact_id: p.contact_id } : {}),
    }))
  )
  const hiddenRef = useRef<HTMLInputElement>(null)
  // Who has been kept, by position. The client's people were typed onto one
  // course and stayed there, so the next course for the same client started
  // from a blank list — the local contacts have had the way out for a while
  // and the ones above them did not.
  const [filed, setFiled] = useState<Record<number, string>>({})
  const [filingRow, setFilingRow] = useState<number | null>(null)
  const hasBilling = pocs.some((p) => p.role === 'billing')

  // The people this course can already reach — its client's, its venue's and
  // its region's, one row each (267). Filing a person out to the library has
  // been possible here for a while; reading one back in has not, so the same
  // name was retyped onto every course for the same client. The local
  // contacts below have had this door the whole time.
  const [offered, setOffered] = useState<Awaited<ReturnType<typeof placeContactsFor>> | null>(null)
  /** Job titles, by record, for the people on this list — read off the
      library rather than stored, so correcting one corrects it here too. */
  const [titles, setTitles] = useState<Record<string, string>>(() => ({ ...knownTitles }))
  const [looking, setLooking] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)

  /** Where a new POC goes: above the billing contact, which stays last. */
  const insertAt = (list: CoursePOC[]) => {
    const at = list.findIndex((c) => c.role === 'billing')
    return at === -1 ? list.length : at
  }
  /** Keys in `filed` are positions, so an insert has to carry the rows below
      it down with the rows themselves — otherwise adding a POC above the
      billing contact moves somebody else's "On file" onto them. */
  const shiftFiled = (from: number) =>
    setFiled((f) =>
      Object.fromEntries(
        Object.entries(f).map(([k, v]) => [Number(k) >= from ? Number(k) + 1 : Number(k), v])
      )
    )

  /** The + POC door. Offers the course's own people when there are any it
      does not already list, and otherwise does what it always did: a blank
      row, which is what the button was asked for. */
  async function addPoc() {
    if (!instanceId) {
      update((n) => void n.splice(insertAt(n), 0, { name: '', phones: [''], emails: [''] }))
      return
    }
    setLooking(true)
    setFailed(null)
    try {
      const saved = await placeContactsFor(instanceId)
      // On the record, not the name: the same person under a typo, or with
      // their title once folded into their name, slipped past a name match
      // and was offered all over again.
      const fresh = saved.filter(
        (c) =>
          !pocs.some(
            (p) => p.contact_id === c.id || p.name.trim().toLowerCase() === c.name.toLowerCase()
          )
      )
      setTitles((t) => {
        const next = { ...t }
        for (const c of saved) if (c.title) next[c.id] = c.title
        return next
      })
      if (fresh.length) setOffered(fresh)
      else {
        shiftFiled(insertAt(pocs))
        update((n) => void n.splice(insertAt(n), 0, { name: '', phones: [''], emails: [''] }))
      }
    } catch (e) {
      setFailed(e instanceof Error ? e.message : 'Could not look up this course’s contacts')
      update((n) => void n.splice(insertAt(n), 0, { name: '', phones: [''], emails: [''] }))
    } finally {
      setLooking(false)
    }
  }

  /** Somebody taken from the library. They arrive already filed — that is
      where they came from — so the row says so instead of offering to file
      them a second time. */
  function takeOffer(c: NonNullable<typeof offered>[number]) {
    const at = insertAt(pocs)
    shiftFiled(at)
    setFiled((f) => ({ ...f, [at]: c.from }))
    if (c.title) setTitles((t) => ({ ...t, [c.id]: c.title as string }))
    update(
      (n) =>
        void n.splice(at, 0, {
          name: c.name,
          phones: c.phones.length ? [...c.phones] : [''],
          emails: c.emails.length ? [...c.emails] : [''],
          contact_id: c.id,
        }),
      { notify: true }
    )
    setOffered(null)
  }

  const cleaned = pocs
    .map((p) => ({
      name: p.name.trim(),
      phones: p.phones.map((s) => s.trim()).filter(Boolean),
      emails: p.emails.map((s) => s.trim()).filter(Boolean),
      ...(p.role ? { role: p.role } : {}),
      ...(p.contact_id ? { contact_id: p.contact_id } : {}),
    }))
    .filter((p) => p.name || p.phones.length || p.emails.length)

  const savedRef = useRef(JSON.stringify(cleaned))
  const saveNext = useRef(false)
  const commit = () => {
    const now = JSON.stringify(cleaned)
    if (!onSave || now === savedRef.current) return
    savedRef.current = now
    onSave(cleaned)
  }
  // A row removed has no field to blur, so it saves once the list has redrawn.
  useEffect(() => {
    if (saveNext.current) {
      saveNext.current = false
      commit()
    }
  })

  function update(mut: (next: CoursePOC[]) => void, opts?: { notify?: boolean }) {
    setPocs((prev) => {
      const next = structuredClone(prev)
      mut(next)
      return next
    })
    if (opts?.notify) {
      saveNext.current = true
      // Wait a tick so the hidden input re-renders with the new value first.
      queueMicrotask(() => hiddenRef.current?.dispatchEvent(new Event('input', { bubbles: true })))
    }
  }

  return (
    <div className="sm:col-span-2 space-y-4" onBlur={commit}>
      <input ref={hiddenRef} type="hidden" name="contacts_json" value={JSON.stringify(cleaned)} readOnly />
      {pocs.map((p, i) => (
        <Fragment key={i}>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-start">
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs text-zinc-400">{labelFor(pocs, i)}</label>
              <span className="flex items-center gap-1.5">
                {instanceId && (filed[i] && filingRow !== i
                  ? (
                    <button
                      type="button"
                      onClick={() => setFilingRow(i)}
                      title={`On file with ${filed[i]} — file them somewhere else too`}
                      className="text-[11px] text-zinc-600 hover:text-zinc-300 transition-colors"
                    >
                      On file ·  change
                    </button>
                  )
                  : (
                    <button
                      type="button"
                      disabled={!p.name.trim()}
                      onClick={() => setFilingRow(filingRow === i ? null : i)}
                      className="text-[11px] text-zinc-500 hover:text-white transition-colors disabled:opacity-40 disabled:hover:text-zinc-500"
                    >
                      {filingRow === i ? 'Close' : 'Save to library'}
                    </button>
                  ))}
                {(i > 0 || p.role === 'billing') && (
                  <button
                    type="button"
                    title={p.role === 'billing' ? 'Remove the billing contact' : 'Remove this POC'}
                    onClick={() => update((n) => void n.splice(i, 1), { notify: true })}
                    className={removeBtnCls}
                  >
                    <TrashIcon />
                  </button>
                )}
                {i === pocs.length - 1 && (
                  <button
                    type="button"
                    title="Add another POC"
                    disabled={looking}
                    // Inserted above the billing contact, which stays last:
                    // it is the end of the list in the same sense that it is
                    // the end of the job.
                    onClick={() => void addPoc()}
                    className={miniBtnCls}
                  >
                    {looking ? '…' : '+ POC'}
                  </button>
                )}
              </span>
            </div>
            <input
              value={p.name}
              placeholder="Name"
              onChange={(e) => update((n) => void (n[i].name = e.target.value))}
              className={inputCls}
            />
            {/* Read off their record, not typed here: what they do and where,
                which is what tells a reader why they would ring them. Shown
                rather than stored so correcting it in the library corrects
                it on every course they are on. */}
            {p.contact_id && titles[p.contact_id] && (
              <p className="text-[11px] text-zinc-500 mt-1">{titles[p.contact_id]}</p>
            )}
          </div>
          <ListField
            label="Phone"
            type="tel"
            values={p.phones}
            onEdit={(j, v) => update((n) => void (n[i].phones[j] = v))}
            onAdd={() => update((n) => void n[i].phones.push(''))}
            onRemove={(j) => update((n) => void n[i].phones.splice(j, 1), { notify: true })}
          />
          <ListField
            label="Email"
            type="email"
            values={p.emails}
            onEdit={(j, v) => update((n) => void (n[i].emails[j] = v))}
            onAdd={() => update((n) => void n[i].emails.push(''))}
            onRemove={(j) => update((n) => void n[i].emails.splice(j, 1), { notify: true })}
          />
        </div>
        {/* Under the row, across all three columns. Drawn beside its own
            button it was a six-field form folded into one column of a
            three-column grid. */}
        {instanceId && filingRow === i && (
          <FileContactCard
            instanceId={instanceId}
            open
            onOpenChange={(v) => setFilingRow(v ? i : null)}
            contact={{
              name: p.name,
              phone: p.phones.find(Boolean),
              email: p.emails.find(Boolean),
              role: p.role === 'billing' ? 'Billing' : undefined,
            }}
            onFiled={(where) => {
              setFiled((f) => ({ ...f, [i]: where }))
              setFilingRow(null)
            }}
          />
        )}
        </Fragment>
      ))}

      {/* Offered under the list, across the full width. Beside the + POC
          button it would be a list of people folded into one column of a
          three-column grid — the same reason the filing card sits here. */}
      {offered && (
        <div className="rounded border border-zinc-800 bg-zinc-900/60 p-2 space-y-1">
          <p className="text-[11px] text-zinc-500 px-1.5 pb-0.5">Already known to this course</p>
          {offered.map((c, i) => (
            <button
              key={i}
              type="button"
              onClick={() => takeOffer(c)}
              className="w-full text-left text-xs px-1.5 py-1 rounded hover:bg-zinc-800/70 transition-colors"
            >
              <span className="text-zinc-200">{c.name}</span>
              {c.title && <span className="text-zinc-400">{' · '}{c.title}</span>}
              <span className="text-zinc-600">
                {' · '}
                {[...c.phones, ...c.emails].join(', ') || 'no number'}
                {' · from '}
                {c.from}
              </span>
              {/* The note stays where it lives. Shown while you choose, so it
                  can inform the choice, and not copied onto the course, where
                  it would still say "ask for his .mil" long after he gave it
                  to us. */}
              {c.note && <span className="block text-zinc-600 pl-1">{c.note}</span>}
            </button>
          ))}
          <div className="flex items-center gap-3 px-1.5 pt-1">
            <button
              type="button"
              onClick={() => {
                shiftFiled(insertAt(pocs))
                update((n) => void n.splice(insertAt(n), 0, { name: '', phones: [''], emails: [''] }))
                setOffered(null)
              }}
              className="text-xs text-zinc-400 hover:text-white transition-colors"
            >
              + Someone else
            </button>
            <button
              type="button"
              onClick={() => setOffered(null)}
              className="text-xs text-zinc-600 hover:text-zinc-300 transition-colors"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {failed && <p className="text-xs text-pr-red">{failed}</p>}

      {/* One box, the state of one fact: invoices follow the point of contact
          unless somebody says otherwise. A checkbox rather than a sentence
          with a link in it because the answer is yes or no and it has to read
          as answerable at a glance — and because it can be unticked, which a
          link that only ever adds a row could not be.

          Unticking asks first when the row has anything in it. Somebody typed
          that person's details, and a checkbox that silently throws away
          typing is a checkbox people stop trusting. */}
      {!hideBilling && <label className="flex items-center gap-2 text-xs text-zinc-400 cursor-pointer w-fit">
        <input
          type="checkbox"
          checked={hasBilling}
          onChange={(e) => {
            if (e.target.checked) {
              update((n) => void n.push({ name: '', phones: [''], emails: [''], role: 'billing' }), { notify: true })
              return
            }
            const row = pocs.find((p) => p.role === 'billing')
            const typed = Boolean(row && (row.name.trim() || row.phones.some(Boolean) || row.emails.some(Boolean)))
            if (typed && !confirm('Remove the billing contact? Invoices will go to the point of contact.')) return
            update(
              (n) => {
                const at = n.findIndex((c) => c.role === 'billing')
                if (at !== -1) n.splice(at, 1)
              },
              { notify: true }
            )
          }}
          className="accent-pr-red"
        />
        Bill someone other than the point of contact
      </label>}

    </div>
  )
}
