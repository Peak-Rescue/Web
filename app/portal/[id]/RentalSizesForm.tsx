'use client'

// A student's own ski rental sizes for one course: given, or the form to give
// them. Same shape as the waiver card above it — done reads as a quiet line
// with a way to change it, not done reads as the thing to do.

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { SKI_ABILITIES, BOOT_CHOICES, abilityLabel, formatHeight, type BootChoice, type MyRentalSizes } from '@/lib/rental-sizes'
import { saveRentalSizes } from './rental-actions'

const HEIGHTS = Array.from({ length: 96 - 48 + 1 }, (_, i) => 48 + i)

const INPUT = 'w-full bg-zinc-950 border border-zinc-700 rounded px-3 py-2 text-sm text-white focus:outline-none focus:border-zinc-500'
const LABEL = 'block text-xs text-zinc-400 mb-1'

export default function RentalSizesForm({ instanceId, mine }: { instanceId: string; mine: MyRentalSizes }) {
  const router = useRouter()
  const s = mine.sizes
  const [editing, setEditing] = useState(!s)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  const [dob, setDob] = useState(s?.dateOfBirth ?? mine.prefill.dateOfBirth ?? '')
  const [height, setHeight] = useState(s ? String(s.heightIn) : '')
  const [weight, setWeight] = useState(s ? String(s.weightLb) : '')
  const [shoe, setShoe] = useState(s?.shoeSize ?? mine.prefill.shoeSize ?? '')
  const [ability, setAbility] = useState<string>(s?.skiAbility ?? '')
  const [boots, setBoots] = useState<'' | BootChoice>(s?.boots ?? '')
  const [note, setNote] = useState(s?.note ?? '')

  if (s && !editing) {
    return (
      <div className="flex items-start gap-3 px-4 py-3 rounded-lg border border-teal-900 bg-teal-950/30">
        <span className="text-teal-400 mt-0.5">✓</span>
        <div className="min-w-0 flex-1">
          <p className="text-sm text-teal-200">Rental sizes in</p>
          <p className="text-xs text-zinc-400 mt-0.5">
            {formatHeight(s.heightIn)} · {s.weightLb} lb · shoe {s.shoeSize} · {abilityLabel(s.skiAbility)} ·{' '}
            {s.boots === 'rent' ? 'renting boots' : s.boots === 'buy' ? 'buying boots' : 'own boots'}
          </p>
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="mt-2 text-xs text-teal-300 hover:text-teal-100 underline transition-colors"
          >
            Change
          </button>
        </div>
      </div>
    )
  }

  function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    if (!boots) { setError('Please say whether you’re renting, buying or bringing boots.'); return }
    startTransition(async () => {
      try {
        await saveRentalSizes(instanceId, {
          dateOfBirth: dob,
          heightIn: Number(height),
          weightLb: Number(weight),
          shoeSize: shoe,
          skiAbility: ability,
          boots,
          note,
        })
        setEditing(false)
        router.refresh()
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not save — please try again.')
      }
    })
  }

  return (
    <form
      onSubmit={submit}
      className={`px-4 py-4 rounded-lg border ${s ? 'border-zinc-800 bg-zinc-900' : 'border-amber-900/70 bg-amber-950/20'}`}
    >
      {!s && <p className="text-sm text-amber-200 font-medium">Your ski rental sizes aren’t in yet</p>}
      <p className="text-xs text-zinc-400 mt-1 mb-4">
        We’re reserving rental skis for the group. The shop sets up your skis and bindings from these.
      </p>

      <div className="grid sm:grid-cols-2 gap-3">
        <div>
          <label className={LABEL} htmlFor="rs-height">Height</label>
          <select id="rs-height" required value={height} onChange={(e) => setHeight(e.target.value)} className={INPUT}>
            <option value="">Select height</option>
            {HEIGHTS.map((h) => <option key={h} value={h}>{formatHeight(h)}</option>)}
          </select>
        </div>
        <div>
          <label className={LABEL} htmlFor="rs-weight">Weight (lb)</label>
          <input
            id="rs-weight" type="number" inputMode="numeric" min={50} max={450} required
            value={weight} onChange={(e) => setWeight(e.target.value)} className={INPUT}
          />
        </div>
        {/* Already on their waiver, so only asked of somebody who hasn't
            signed one. The waiver's date still travels with the save. */}
        {!mine.prefill.dateOfBirth && (
          <div>
            <label className={LABEL} htmlFor="rs-dob">Date of birth</label>
            <input id="rs-dob" type="date" required value={dob} onChange={(e) => setDob(e.target.value)} className={INPUT} />
          </div>
        )}
        <div>
          <label className={LABEL} htmlFor="rs-shoe">US shoe size</label>
          <input
            id="rs-shoe" type="text" required maxLength={40}
            value={shoe} onChange={(e) => setShoe(e.target.value)} className={INPUT}
          />
        </div>
      </div>

      <fieldset className="mt-4">
        <legend className={LABEL}>Skier type</legend>
        <div className="space-y-2">
          {SKI_ABILITIES.map((a) => (
            <label key={a.value} className="flex items-start gap-2 text-sm text-zinc-200 cursor-pointer">
              <input
                type="radio" name="rs-ability" value={a.value} required
                checked={ability === a.value} onChange={() => setAbility(a.value)} className="mt-1"
              />
              <span>
                {a.label}
                <span className="block text-xs text-zinc-500">{a.hint}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="mt-4">
        <legend className={LABEL}>Boots</legend>
        <div className="space-y-2">
          {BOOT_CHOICES.map((c) => (
            <label key={c.value} className="flex items-center gap-2 text-sm text-zinc-200 cursor-pointer">
              <input type="radio" name="rs-boots" checked={boots === c.value} onChange={() => setBoots(c.value)} />
              {c.label}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="mt-4">
        <label className={LABEL} htmlFor="rs-note">Anything the shop should know</label>
        <input
          id="rs-note" type="text" maxLength={500}
          value={note} onChange={(e) => setNote(e.target.value)} className={INPUT}
        />
      </div>

      {error && <p className="text-xs text-red-400 mt-3">{error}</p>}

      <div className="flex items-center gap-3 mt-4">
        <button
          type="submit"
          disabled={pending}
          className="px-4 py-2 bg-pr-red hover:bg-pr-red-dark disabled:opacity-50 text-white rounded text-sm font-medium transition-colors"
        >
          {pending ? 'Saving…' : 'Save sizes'}
        </button>
        {s && (
          <button
            type="button"
            onClick={() => setEditing(false)}
            className="text-xs text-zinc-400 hover:text-zinc-200 transition-colors"
          >
            Cancel
          </button>
        )}
      </div>
    </form>
  )
}
