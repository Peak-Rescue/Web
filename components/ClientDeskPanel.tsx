'use client'

import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { btn } from '@/lib/ui'
import ClientTree from '@/app/admin/clients/ClientTree'
import { clientDesk } from '@/app/admin/clients/actions'
import { type ClientDesk } from '@/lib/client-desk'
import { type ClientRow } from '@/lib/clients'

// The client list itself, opened beside whatever is being filled out, so a
// client noticed to be wrong — misnamed, missing a team, a duplicate — is put
// right from where it was noticed, with every tool the Clients page has.
//
// Drawn into the page body so it sits outside the host's form: its own forms
// and Enter keys are its own. Its events still travel up the React tree, so
// the host keeps them from reaching anything that auto-saves.

export default function ClientDeskPanel({
  focusId,
  onClose,
  onRows,
}: {
  focusId: string | null
  onClose: () => void
  /** The tree as it stands after every change, for the host's own copy. */
  onRows: (rows: ClientRow[]) => void
}) {
  const [desk, setDesk] = useState<(ClientDesk & { me: string }) | null>(null)
  const [error, setError] = useState(false)

  // Read on open and again after every change made in it. The answer lands
  // in a callback, not in the effect, so the list is drawn once per read.
  const load = useCallback(() => {
    clientDesk().then(
      (d) => {
        setDesk(d)
        onRows(d.rows)
      },
      () => setError(true)
    )
  }, [onRows])

  useEffect(load, [load])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !(e.target as HTMLElement).closest('input, textarea, select')) onClose()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])

  return createPortal(
    <div className="fixed inset-0 z-[70] flex justify-end" role="dialog" aria-modal="true" aria-label="Clients">
      <div className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div className="relative h-full w-full max-w-3xl overflow-y-auto bg-zinc-950 border-l border-zinc-800 text-white">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-zinc-800 bg-zinc-950/95 px-5 py-3">
          <h2 className="text-lg font-semibold">Clients</h2>
          <button type="button" className={btn.secondary} onClick={onClose}>
            Done
          </button>
        </div>
        <div className="px-5 pb-10">
          {error ? (
            <p className="mt-6 text-sm text-red-400">The client list didn&rsquo;t load. Close this and try again.</p>
          ) : !desk ? (
            <p className="mt-6 text-sm text-zinc-500">Loading…</p>
          ) : (
            <ClientTree
              rows={desk.rows}
              signoffs={desk.signoffs}
              me={desk.me}
              courseCounts={desk.courseCounts}
              contactsByOwner={desk.contactsByOwner}
              focusId={focusId}
              onChanged={load}
            />
          )}
        </div>
      </div>
    </div>,
    document.body
  )
}
