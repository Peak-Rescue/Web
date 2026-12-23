// Ski rental sizes: what a rental shop needs per skier, asked of each person
// on a course that has the ask switched on.
//
// The fields are the shop's own booking form, field for field, so whoever
// enters the group into the shop's site copies across rather than translates.
// Name comes from the profile; date of birth is prefilled from their waiver,
// because they typed it there a week ago.

import type { createAdminClient } from '@/lib/supabase/admin'
import { courseDisplayName } from '@/lib/courses'

type Admin = ReturnType<typeof createAdminClient>

export const SKI_ABILITIES = [
  { value: 'cautious', label: 'Cautious', hint: 'Slower speeds, moderate slopes, lower release settings' },
  { value: 'moderate', label: 'Moderate', hint: 'A variety of speeds and terrain' },
  { value: 'aggressive', label: 'Aggressive', hint: 'High speeds, steep and difficult terrain, higher release settings' },
] as const

export type SkiAbility = (typeof SKI_ABILITIES)[number]['value']

export const BOOT_CHOICES = [
  { value: 'rent', label: 'I’m renting boots', short: 'Rent' },
  { value: 'buy', label: 'I’m buying boots at the shop', short: 'Buy' },
  { value: 'own', label: 'I’m bringing my own boots', short: 'Own' },
] as const

export type BootChoice = (typeof BOOT_CHOICES)[number]['value']

export const SKI_CHOICES = [
  { value: 'rent', short: 'Rent' },
  { value: 'own', short: 'Own' },
] as const

export type SkiChoice = (typeof SKI_CHOICES)[number]['value']

export type BookingTally = {
  skis: number
  rentBoots: number
  buyBoots: number
  /** People renting skis or boots, by how many days, shortest first. */
  byDays: { days: number; people: number }[]
}

/** What the shop is being asked for, in the numbers its email used. Only
    rentals count towards the days: somebody bringing both has none. */
export function bookingTally(sizes: RentalSizes[], courseDays: number): BookingTally {
  const byDays = new Map<number, number>()
  for (const s of sizes) {
    if (!rentsAnything(s)) continue
    const n = s.rentalDays ?? courseDays
    if (n > 0) byDays.set(n, (byDays.get(n) ?? 0) + 1)
  }
  return {
    skis: sizes.filter((s) => s.skis === 'rent').length,
    rentBoots: sizes.filter((s) => s.boots === 'rent').length,
    buyBoots: sizes.filter((s) => s.boots === 'buy').length,
    byDays: [...byDays].sort(([a], [b]) => a - b).map(([days, people]) => ({ days, people })),
  }
}

export function rentsAnything(s: Pick<RentalSizes, 'skis' | 'boots'>): boolean {
  return s.skis === 'rent' || s.boots === 'rent'
}

export function abilityLabel(v: string): string {
  return SKI_ABILITIES.find((a) => a.value === v)?.label ?? v
}

export type RentalSizes = {
  dateOfBirth: string
  heightIn: number
  weightLb: number
  shoeSize: string
  skiAbility: SkiAbility
  boots: BootChoice
  skis: SkiChoice
  /** Days from the first course day. Null is the whole course. */
  rentalDays: number | null
  note: string | null
  updatedAt: string
}

/** 70 → "5ft 10in", the way the shop's dropdown writes it. */
export function formatHeight(inches: number): string {
  return `${Math.floor(inches / 12)}ft ${inches % 12}in`
}

const SELECT = 'date_of_birth, height_in, weight_lb, shoe_size, ski_ability, boots, skis, rental_days, note, updated_at'

type Row = {
  date_of_birth: string
  height_in: number
  weight_lb: number
  shoe_size: string
  ski_ability: SkiAbility
  boots: BootChoice
  skis: SkiChoice
  rental_days: number | null
  note: string | null
  updated_at: string
}

function fromRow(r: Row): RentalSizes {
  return {
    dateOfBirth: r.date_of_birth,
    heightIn: r.height_in,
    weightLb: r.weight_lb,
    shoeSize: r.shoe_size,
    skiAbility: r.ski_ability,
    boots: r.boots,
    skis: r.skis,
    rentalDays: r.rental_days,
    note: r.note,
    updatedAt: r.updated_at,
  }
}

export type MyRentalSizes = {
  sizes: RentalSizes | null
  prefill: { dateOfBirth: string | null; shoeSize: string | null }
}

/** The signed-in person's own answer for one course, or null when the course
    doesn't ask or they aren't enrolled on it. */
export async function loadMyRentalSizes(
  admin: Admin,
  instanceId: string,
  userId: string
): Promise<MyRentalSizes | null> {
  const [{ data: inst }, { data: enrollment }] = await Promise.all([
    admin.from('course_instances').select('asks_rental_sizes').eq('id', instanceId).single(),
    admin.from('enrollments').select('id').eq('instance_id', instanceId).eq('user_id', userId).maybeSingle(),
  ])
  if (!inst?.asks_rental_sizes || !enrollment) return null

  const [{ data: row }, { data: waiver }, { data: profile }] = await Promise.all([
    admin.from('enrollment_rental_sizes').select(SELECT).eq('enrollment_id', enrollment.id).maybeSingle(),
    admin
      .from('waiver_signatures')
      .select('date_of_birth')
      .eq('profile_id', userId)
      .eq('signer_role', 'adult')
      .order('signed_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    admin.from('profiles').select('size_shoes').eq('id', userId).single(),
  ])

  return {
    sizes: row ? fromRow(row as Row) : null,
    prefill: {
      dateOfBirth: (waiver?.date_of_birth as string | undefined) ?? null,
      shoeSize: (profile?.size_shoes as string | null | undefined)?.trim() || null,
    },
  }
}

export type CourseRentalPerson = {
  enrollmentId: string
  name: string
  email: string
  sizes: RentalSizes | null
  lastAskedAt: string | null
}

export const RENTAL_ASK_KIND = 'rental_sizes'

/** dedupe_key is `${instanceId}:${enrollmentId}:${sentAt}`. */
function lastAskedByEnrollment(log: { dedupe_key: string; sent_at: string }[] | null): Map<string, string> {
  const lastAsked = new Map<string, string>()
  for (const l of log ?? []) {
    const enrollmentId = l.dedupe_key.split(':')[1]
    const seen = lastAsked.get(enrollmentId)
    if (!seen || l.sent_at > seen) lastAsked.set(enrollmentId, l.sent_at)
  }
  return lastAsked
}

/** Everybody on the course and what each has given, for the staff table. */
export async function loadCourseRentalSizes(admin: Admin, instanceId: string): Promise<CourseRentalPerson[]> {
  const { data: enrollments } = await admin
    .from('enrollments')
    .select('id, user_id, profiles(first_name, last_name, email)')
    .eq('instance_id', instanceId)
  const ids = (enrollments ?? []).map((e) => e.id as string)
  if (ids.length === 0) return []

  const [{ data: rows }, { data: log }] = await Promise.all([
    admin.from('enrollment_rental_sizes').select(`enrollment_id, ${SELECT}`).in('enrollment_id', ids),
    admin
      .from('notification_log')
      .select('dedupe_key, sent_at')
      .eq('kind', RENTAL_ASK_KIND)
      .like('dedupe_key', `${instanceId}:%`),
  ])

  const byEnrollment = new Map((rows ?? []).map((r) => [r.enrollment_id as string, fromRow(r as unknown as Row)]))
  const lastAsked = lastAskedByEnrollment(log)

  return (enrollments ?? [])
    .map((e) => {
      const p = (Array.isArray(e.profiles) ? e.profiles[0] : e.profiles) as
        { first_name: string | null; last_name: string | null; email: string | null } | null
      return {
        enrollmentId: e.id as string,
        name: [p?.first_name, p?.last_name].filter(Boolean).join(' ').trim() || 'Unnamed',
        email: (p?.email ?? '').trim(),
        sizes: byEnrollment.get(e.id as string) ?? null,
        lastAskedAt: lastAsked.get(e.id as string) ?? null,
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name))
}

export type RentalStatusPerson = {
  enrollmentId: string
  name: string
  isIn: boolean
  lastAskedAt: string | null
}

/** Who is in and who isn't, for the organizer's link. Its own read rather than
    a trimmed loadCourseRentalSizes, so no measurement is ever fetched for a
    page without a sign-in. It throws where that one shrugs: a failed read here
    would list everybody as missing to the person about to chase them. */
export async function loadRentalStatus(admin: Admin, instanceId: string): Promise<RentalStatusPerson[]> {
  const { data: enrollments, error } = await admin
    .from('enrollments')
    .select('id, profiles(first_name, last_name)')
    .eq('instance_id', instanceId)
  if (error) throw new Error('Could not load the rental status.')
  const ids = (enrollments ?? []).map((e) => e.id as string)
  if (ids.length === 0) return []

  const [{ data: rows, error: rowsError }, { data: log, error: logError }] = await Promise.all([
    admin.from('enrollment_rental_sizes').select('enrollment_id').in('enrollment_id', ids),
    admin
      .from('notification_log')
      .select('dedupe_key, sent_at')
      .eq('kind', RENTAL_ASK_KIND)
      .like('dedupe_key', `${instanceId}:%`),
  ])
  if (rowsError || logError) throw new Error('Could not load the rental status.')

  const isIn = new Set((rows ?? []).map((r) => r.enrollment_id as string))
  const lastAsked = lastAskedByEnrollment(log)
  return (enrollments ?? [])
    .map((e) => {
      const p = (Array.isArray(e.profiles) ? e.profiles[0] : e.profiles) as
        { first_name: string | null; last_name: string | null } | null
      return {
        enrollmentId: e.id as string,
        name: [p?.first_name, p?.last_name].filter(Boolean).join(' ').trim() || 'Unnamed',
        isIn: isIn.has(e.id as string),
        lastAskedAt: lastAsked.get(e.id as string) ?? null,
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name))
}

export function siteUrl(): string {
  return process.env.NEXT_PUBLIC_SITE_URL || 'https://peak-rescue.com'
}

/** The ask. One letter, addressed to its reader. */
export function rentalAskEmail(
  firstName: string,
  courseName: string,
  instanceId: string
): { subject: string; text: string } {
  return {
    subject: 'Your ski rental sizes',
    text: [
      `Hey ${firstName},`,
      '',
      `We need your height, weight, shoe size, skier type and whether you need rental boots or are purchasing them to book your ski rental for ${courseName}. Please go to this link and fill it out:`,
      '',
      `${siteUrl()}/portal/${instanceId}`,
      '',
      'Thanks,',
      'Peak Rescue',
    ].join('\n'),
  }
}

export function courseNameOf(inst: { course_type: string; custom_title: string | null }): string {
  return courseDisplayName(inst.course_type, inst.custom_title)
}
