// The kit we order for somebody, and where we mail it.
//
// One list, shared by the form, the two server actions that write it and the
// nudge that asks people to fill it in, so adding a size is a one-line change
// in one file rather than four that drift.
//
// Every size is free text. The answers we already hold run to "32-30, medium",
// "W's 8.5 / M's 7" and "44.5-45.5"; whoever places the order wants all of
// that, not a letter we rounded it to.

export const SIZE_FIELDS = [
  { key: 'size_shirt',   label: 'Top' },
  { key: 'size_pants',   label: 'Pants' },
  { key: 'size_gloves',  label: 'Gloves' },
  { key: 'size_hat',     label: 'Helmet / hat' },
  { key: 'size_shoes',   label: 'Shoes' },
  {
    key: 'size_harness',
    label: 'Harness',
    hint: 'Brands size harnesses differently — a letter, a number, or a waist measurement. Give it however yours is labelled, and say which harness if you know.',
  },
] as const

export type SizeKey = (typeof SIZE_FIELDS)[number]['key']

/** The columns this form owns, as the profile row holds them. */
export const PERSONAL_KIT_COLUMNS = ['home_address', ...SIZE_FIELDS.map(f => f.key)] as const

export type ProfileFormValues = {
  email: string
  phone: string
  emergency_name: string
  emergency_relationship: string
  emergency_phone: string
  home_address: string
} & Record<SizeKey, string>

/** What a profile row looks like for the "still missing" question below. */
export type PersonalKit = Partial<Record<SizeKey | 'home_address', string | null>>

/** Which of these a person has not answered yet — the nudge's whole basis. */
export function missingPersonalKit(kit: PersonalKit): string[] {
  const missing: string[] = []
  if (!kit.home_address?.trim()) missing.push('home address')
  for (const f of SIZE_FIELDS) {
    if (!kit[f.key]?.trim()) missing.push(f.label.toLowerCase())
  }
  return missing
}
