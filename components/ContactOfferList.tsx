'use client'

import { useState } from 'react'
import ContactEditor from '@/components/ContactEditor'
import { scopeOf } from '@/lib/contact-homes'
import type { placeContactsFor } from '@/app/admin/courses/resource-actions'

export type ContactOffer = Awaited<ReturnType<typeof placeContactsFor>>[number]

// The people a course can already reach, offered before a blank row is.
//
// Shared by the course's POCs and its local contacts, which drew the same
// list twice and were already drifting apart — only one of them showed where
// a person was known from.
//
// Each one can be corrected here. Noticing somebody has changed jobs at the
// moment you reach for them is the likeliest time to notice at all, and
// before this the only thing the screen let you do about it was import the
// stale version and go looking for the book afterwards. Which is how a
// second copy of a person gets typed.
export default function ContactOfferList({
  offered,
  onPick,
  onBlank,
  onCancel,
  onChanged,
  blankLabel = '+ Someone else',
}: {
  offered: ContactOffer[]
  onPick: (c: ContactOffer) => void
  onBlank: () => void
  onCancel: () => void
  /** An edit landed: the caller re-reads the list so what it shows is what
      the book now says. */
  onChanged: () => void
  blankLabel?: string
}) {
  const [editing, setEditing] = useState<string | null>(null)

  return (
    <div className="rounded border border-zinc-800 bg-zinc-900/60 p-2 space-y-1">
      <p className="text-[11px] text-zinc-500 px-1.5 pb-0.5">Already known to this course</p>
      {offered.map((c) => {
        const home = c.homes[0]
        const scope = home ? scopeOf(home.key) : null
        return (
          <div key={c.id}>
            <div className="flex items-start gap-1.5">
              <button
                type="button"
                onClick={() => onPick(c)}
                className="flex-1 text-left text-xs px-1.5 py-1 rounded hover:bg-zinc-800/70 transition-colors"
              >
                <span className="text-zinc-200">{c.name}</span>
                {c.title && <span className="text-zinc-400">{' · '}{c.title}</span>}
                <span className="text-zinc-600">
                  {' · '}
                  {[...c.phones, ...c.emails].join(', ') || 'no number'}
                  {' · from '}
                  {c.from}
                </span>
                {/* Shown while you choose, so it can inform the choice, and
                    never copied onto the course — where it would still say
                    "ask for his .mil" long after he gave it to us. */}
                {c.note && <span className="block text-zinc-600 pl-1">{c.note}</span>}
              </button>
              {scope && (
                <button
                  type="button"
                  onClick={() => setEditing(editing === c.id ? null : c.id)}
                  title="Correct this person in the book"
                  className="px-1.5 text-[11px] leading-5 text-zinc-500 hover:text-white border border-zinc-700 hover:border-zinc-500 rounded transition-colors shrink-0"
                >
                  {editing === c.id ? 'Close' : 'Edit'}
                </button>
              )}
            </div>
            {editing === c.id && scope && home && (
              <div className="mt-1 mb-2">
                <ContactEditor
                  scope={scope}
                  scopeLabel={home.label}
                  contact={{
                    id: c.id,
                    name: c.name,
                    role: c.title,
                    phone: c.phones[0] ?? null,
                    email: c.emails[0] ?? null,
                    note: c.note,
                    homes: c.homes,
                  }}
                  onDone={() => {
                    setEditing(null)
                    onChanged()
                  }}
                />
              </div>
            )}
          </div>
        )
      })}
      <div className="flex items-center gap-3 px-1.5 pt-1">
        <button
          type="button"
          onClick={onBlank}
          className="text-xs text-zinc-400 hover:text-white transition-colors"
        >
          {blankLabel}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="text-xs text-zinc-600 hover:text-zinc-300 transition-colors"
        >
          Cancel
        </button>
      </div>
    </div>
  )
}
