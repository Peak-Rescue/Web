// The personal half of somebody's contact details. Deliberately NOT the
// address they sign in with — that one lives on the account itself and is
// chosen through SignInAddressPicker. Naming this field "Email" was most of
// why the two were confused for each other.
//
// Sizes and the home address live here too, because they are the same kind of
// fact: theirs, about them, and useless the moment they go stale. They used to
// sit in a Google Form's responses sheet that the person who answered it could
// never open again. Every size is a free text box — the answers we hold run to
// "32-30, medium" and "W's 8.5 / M's 7", and whoever is placing the order
// wants the whole of that, not a letter we rounded it to.
'use client'

import { useState } from 'react'
import { formatPhone } from '@/lib/phone'
import InfoHint from '@/components/InfoHint'
import { SIZE_FIELDS, type SizeKey, type ProfileFormValues } from '@/lib/profile-sizes'

type Props = {
  initialEmail: string | null
  initialPhone: string | null
  initialEmergencyName: string | null
  initialEmergencyRelationship: string | null
  initialEmergencyPhone: string | null
  initialHomeAddress: string | null
  initialSizes: Partial<Record<SizeKey, string | null>>
  onUpdateProfile: (data: ProfileFormValues) => Promise<void>
}

const INPUT =
  'w-full px-3 py-2 bg-zinc-800 border border-zinc-600 rounded text-white placeholder-zinc-500 focus:outline-none focus:border-pr-red'

export default function ProfileForm({
  initialEmail,
  initialPhone,
  initialEmergencyName,
  initialEmergencyRelationship,
  initialEmergencyPhone,
  initialHomeAddress,
  initialSizes,
  onUpdateProfile,
}: Props) {
  const [email, setEmail] = useState(initialEmail ?? '')
  const [phone, setPhone] = useState(formatPhone(initialPhone) ?? '')
  const [emergencyName, setEmergencyName] = useState(initialEmergencyName ?? '')
  const [emergencyRelationship, setEmergencyRelationship] = useState(initialEmergencyRelationship ?? '')
  const [emergencyPhone, setEmergencyPhone] = useState(formatPhone(initialEmergencyPhone) ?? '')
  const [homeAddress, setHomeAddress] = useState(initialHomeAddress ?? '')

  const initialSizeValues = Object.fromEntries(
    SIZE_FIELDS.map(f => [f.key, initialSizes[f.key] ?? '']),
  ) as Record<SizeKey, string>
  const [sizes, setSizes] = useState(initialSizeValues)

  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)

  const dirty =
    email !== (initialEmail ?? '') ||
    phone !== (formatPhone(initialPhone) ?? '') ||
    emergencyName !== (initialEmergencyName ?? '') ||
    emergencyRelationship !== (initialEmergencyRelationship ?? '') ||
    emergencyPhone !== (formatPhone(initialEmergencyPhone) ?? '') ||
    homeAddress !== (initialHomeAddress ?? '') ||
    SIZE_FIELDS.some(f => sizes[f.key] !== initialSizeValues[f.key])

  async function handleSubmit(e: React.SyntheticEvent<HTMLFormElement>) {
    e.preventDefault()
    setSaving(true)
    try {
      await onUpdateProfile({
        email,
        phone,
        emergency_name: emergencyName,
        emergency_relationship: emergencyRelationship,
        emergency_phone: emergencyPhone,
        home_address: homeAddress,
        ...sizes,
      })
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
    } catch (err) {
      alert(`Save failed: ${err}`)
    }
    setSaving(false)
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6 max-w-sm">
      <div className="space-y-3">
        <div>
          <label className="block text-sm text-zinc-400 mb-1">Personal email</label>
          <input
            type="email"
            value={email}
            onChange={e => setEmail(e.target.value)}
            placeholder="you@example.com"
            className={INPUT}
          />
        </div>
        <div>
          <label className="block text-sm text-zinc-400 mb-1">Phone</label>
          <input
            type="tel"
            value={phone}
            onChange={e => setPhone(e.target.value)}
            placeholder="+1 (555) 000-0000"
            className={INPUT}
          />
        </div>
        <div>
          <label className="block text-sm text-zinc-400 mb-1 inline-flex items-center gap-1.5">
            Home address
            <InfoHint text="Where we mail your gear and anything else that has to reach you. Not shown to students or clients." />
          </label>
          <textarea
            value={homeAddress}
            onChange={e => setHomeAddress(e.target.value)}
            rows={3}
            className={`${INPUT} resize-y`}
          />
        </div>
      </div>

      <div className="border-t border-zinc-700 pt-5">
        <h3 className="text-sm font-medium text-zinc-300 mb-1 inline-flex items-center gap-1.5">
          Sizes
          <InfoHint text="What we order your uniform and kit in. Write them however they come — brand, range, two numbers, whatever you would tell a shop." />
        </h3>
        <p className="text-xs text-zinc-500 mb-3">Leave anything you are unsure of blank.</p>
        <div className="grid grid-cols-2 gap-3">
          {SIZE_FIELDS.map(f => (
            <div key={f.key}>
              <label className="block text-sm text-zinc-400 mb-1 inline-flex items-center gap-1.5">
                {f.label}
                {'hint' in f && f.hint ? <InfoHint text={f.hint} /> : null}
              </label>
              <input
                type="text"
                value={sizes[f.key]}
                onChange={e => setSizes(s => ({ ...s, [f.key]: e.target.value }))}
                className={INPUT}
              />
            </div>
          ))}
        </div>
      </div>

      <div className="border-t border-zinc-700 pt-5">
        <h3 className="text-sm font-medium text-zinc-300 mb-3">Emergency Contact</h3>
        <div className="space-y-3">
          <div>
            <label className="block text-sm text-zinc-400 mb-1">Name</label>
            <input
              type="text"
              value={emergencyName}
              onChange={e => setEmergencyName(e.target.value)}
              placeholder="Jane Smith"
              className={INPUT}
            />
          </div>
          <div>
            <label className="block text-sm text-zinc-400 mb-1">Relationship</label>
            <input
              type="text"
              value={emergencyRelationship}
              onChange={e => setEmergencyRelationship(e.target.value)}
              placeholder="Spouse, Parent, Friend…"
              className={INPUT}
            />
          </div>
          <div>
            <label className="block text-sm text-zinc-400 mb-1">Phone</label>
            <input
              type="tel"
              value={emergencyPhone}
              onChange={e => setEmergencyPhone(e.target.value)}
              placeholder="+1 (555) 000-0000"
              className={INPUT}
            />
          </div>
        </div>
      </div>

      <button
        type="submit"
        disabled={saving || !dirty}
        className="px-4 py-2 bg-pr-red hover:bg-pr-red-dark disabled:opacity-50 text-white rounded font-medium transition-colors"
      >
        {saving ? 'Saving…' : saved ? 'Saved ✓' : 'Save'}
      </button>
    </form>
  )
}
