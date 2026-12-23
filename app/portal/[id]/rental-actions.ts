'use server'

// Ski rental sizes: the student saving their own, and the staff switching the
// ask on and sending it. Types live in lib/rental-sizes — a use-server file
// that re-exports a type 500s every action in it.

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireCourseStaff } from '@/lib/course-access'
import { sendMail } from '@/lib/mailer'
import {
  SKI_ABILITIES,
  BOOT_CHOICES,
  SKI_CHOICES,
  RENTAL_ASK_KIND,
  courseNameOf,
  loadCourseRentalSizes,
  rentalAskEmail,
} from '@/lib/rental-sizes'

type SaveInput = {
  dateOfBirth: string
  heightIn: number
  weightLb: number
  shoeSize: string
  skiAbility: string
  boots: string
  note?: string
}

/** Saves the signed-in student's own sizes. Identity is the session; the
    enrollment on this course is the permission. */
export async function saveRentalSizes(instanceId: string, input: SaveInput): Promise<void> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Please sign in again to save your sizes.')

  const admin = createAdminClient()
  const [{ data: inst }, { data: enrollment }] = await Promise.all([
    admin.from('course_instances').select('asks_rental_sizes').eq('id', instanceId).single(),
    admin.from('enrollments').select('id').eq('instance_id', instanceId).eq('user_id', user.id).maybeSingle(),
  ])
  if (!enrollment) throw new Error('You are not enrolled on this course.')
  if (!inst?.asks_rental_sizes) throw new Error('This course is not collecting rental sizes.')

  const dob = (input.dateOfBirth ?? '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) throw new Error('Please enter your date of birth.')
  const height = Math.round(Number(input.heightIn))
  if (!Number.isFinite(height) || height < 36 || height > 96) throw new Error('Please choose your height.')
  const weight = Math.round(Number(input.weightLb))
  if (!Number.isFinite(weight) || weight < 50 || weight > 450) throw new Error('Please enter your weight in pounds.')
  const shoe = (input.shoeSize ?? '').trim().slice(0, 40)
  if (!shoe) throw new Error('Please enter your shoe size.')
  if (!SKI_ABILITIES.some((a) => a.value === input.skiAbility)) throw new Error('Please choose your skier type.')
  if (!BOOT_CHOICES.some((b) => b.value === input.boots)) throw new Error('Please say whether you’re renting, buying or bringing boots.')

  const { error } = await admin.from('enrollment_rental_sizes').upsert(
    {
      enrollment_id: enrollment.id,
      date_of_birth: dob,
      height_in: height,
      weight_lb: weight,
      shoe_size: shoe,
      ski_ability: input.skiAbility,
      boots: input.boots,
      note: (input.note ?? '').trim().slice(0, 500) || null,
    },
    { onConflict: 'enrollment_id' }
  )
  if (error) throw new Error('Could not save your sizes — please try again.')

  // A shoe size given here is one they won't have to give again.
  const { data: profile } = await admin.from('profiles').select('size_shoes').eq('id', user.id).single()
  if (!profile?.size_shoes?.trim()) {
    await admin.from('profiles').update({ size_shoes: shoe }).eq('id', user.id)
  }

  revalidatePath(`/portal/${instanceId}`)
}

/** What to book for one person, corrected by staff in the table. */
export async function setRentalPlan(
  instanceId: string,
  enrollmentId: string,
  patch: { skis?: string; boots?: string; rentalDays?: number | null }
): Promise<void> {
  const { admin } = await requireCourseStaff(instanceId)
  const update: Record<string, unknown> = {}
  if (patch.skis !== undefined) {
    if (!SKI_CHOICES.some((c) => c.value === patch.skis)) throw new Error('Pick rent or own.')
    update.skis = patch.skis
  }
  if (patch.boots !== undefined) {
    if (!BOOT_CHOICES.some((c) => c.value === patch.boots)) throw new Error('Pick rent, buy or own.')
    update.boots = patch.boots
  }
  if (patch.rentalDays !== undefined) {
    const n = patch.rentalDays
    if (n !== null && (!Number.isInteger(n) || n < 1 || n > 60)) throw new Error('Pick a number of days.')
    update.rental_days = n
  }
  if (Object.keys(update).length === 0) return

  // The permission is for this course, so the row has to be this course's.
  const { data: enrollment } = await admin
    .from('enrollments').select('id').eq('id', enrollmentId).eq('instance_id', instanceId).maybeSingle()
  if (!enrollment) throw new Error('That person is not on this course.')
  const { data, error } = await admin
    .from('enrollment_rental_sizes').update(update).eq('enrollment_id', enrollmentId).select('enrollment_id')
  if (error || !data?.length) throw new Error('Could not save that.')
  revalidatePath(`/portal/${instanceId}`)
}

/** Switches the ask on or off for a course. Staff on the course only. */
export async function setAsksRentalSizes(instanceId: string, on: boolean): Promise<void> {
  const { admin } = await requireCourseStaff(instanceId)
  const { error } = await admin.from('course_instances').update({ asks_rental_sizes: on }).eq('id', instanceId)
  if (error) throw new Error('Could not update the course.')
  revalidatePath(`/portal/${instanceId}`)
}

/** Makes the organizer's names-only status link, or turns it off. A fresh token
    every time it is made, so a link turned off stays dead. */
export async function setRentalStatusLink(instanceId: string, on: boolean): Promise<void> {
  const { admin } = await requireCourseStaff(instanceId)
  const { error } = await admin
    .from('course_instances')
    .update({ rental_status_token: on ? crypto.randomUUID() : null })
    .eq('id', instanceId)
  if (error) throw new Error('Could not update the link.')
  revalidatePath(`/portal/${instanceId}`)
}

/** Emails everyone on the course who hasn't given their sizes yet. Every send
    is logged, so the panel can say when each person was last asked. */
export async function sendRentalSizeAsk(
  instanceId: string,
  letter?: { subject: string; text: string },
  /** Who to send to, picked in the window. Anyone who has since filled theirs
      in is dropped regardless. Omitted means everybody still missing. */
  enrollmentIds?: string[]
): Promise<{ sent: number; failed: number; noEmail: number }> {
  const { admin } = await requireCourseStaff(instanceId)
  const subject = letter?.subject.trim().slice(0, 200)
  const body = letter?.text.trim().slice(0, 5000)
  if (letter && (!subject || !body)) throw new Error('The letter needs a subject and a message.')
  const { data: inst } = await admin
    .from('course_instances')
    .select('course_type, custom_title, asks_rental_sizes')
    .eq('id', instanceId)
    .single()
  if (!inst?.asks_rental_sizes) throw new Error('Switch the rental sizes ask on first.')

  const picked = enrollmentIds ? new Set(enrollmentIds) : null
  const people = (await loadCourseRentalSizes(admin, instanceId))
    .filter((p) => !p.sizes && (!picked || picked.has(p.enrollmentId)))
  if (people.length === 0) throw new Error('Nobody picked still needs to fill theirs in.')
  const courseName = courseNameOf(inst)

  let sent = 0, failed = 0, noEmail = 0
  for (const p of people) {
    if (!p.email) { noEmail++; continue }
    const firstName = p.name.split(' ')[0] || 'there'
    // An edited letter is a template: {first name} becomes each reader's own.
    const mail = subject && body
      ? { subject, text: body.replaceAll('{first name}', firstName) }
      : rentalAskEmail(firstName, courseName, instanceId)
    const { error } = await sendMail({
      from: 'Peak Rescue Portal <noreply@peak-rescue.com>',
      to: [p.email],
      subject: mail.subject,
      text: mail.text,
    })
    if (error) {
      console.error(`Rental sizes ask to ${p.email} failed:`, error)
      failed++
      continue
    }
    sent++
    await admin.from('notification_log').insert({
      kind: RENTAL_ASK_KIND,
      dedupe_key: `${instanceId}:${p.enrollmentId}:${new Date().toISOString()}`,
    })
  }

  revalidatePath(`/portal/${instanceId}`)
  return { sent, failed, noEmail }
}
