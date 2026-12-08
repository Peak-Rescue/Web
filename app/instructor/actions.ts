'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { certDocPath, CERT_BUCKET } from '@/lib/cert-docs'
import { type CertType } from '@/lib/certs'
import { normalizePhone } from '@/lib/phone'
import { setSignInAddress } from '@/lib/sign-in-address'
import { type ActionRefusal } from '@/lib/action-result'
import { CAPABILITY_ORDER } from '@/lib/capabilities'
import type { ProfileFormValues } from '@/lib/profile-sizes'

// The sectors an alert can be filtered by — courseSector() only ever answers
// one of these two.
const ALERT_SECTORS = ['civilian', 'military']

export async function upsertCert(formData: FormData) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Not authenticated')

  const cert_type = formData.get('cert_type') as CertType
  const level = (formData.get('level') as string) || null
  const expires_at = (formData.get('expires_at') as string) || null
  const notes = (formData.get('notes') as string) || null
  const existingId = formData.get('id') as string | null

  const admin = createAdminClient()
  let result

  if (existingId) {
    const { data, error } = await admin
      .from('instructor_certs')
      .update({ cert_type, level, expires_at, notes })
      .eq('id', existingId)
      .eq('instructor_id', user.id)
      .select('id, cert_type, level, expires_at, notes, updated_at')
      .single()
    if (error) throw new Error(error.message)
    result = data
  } else {
    const { data, error } = await admin
      .from('instructor_certs')
      .insert({ instructor_id: user.id, cert_type, level, expires_at, notes })
      .select('id, cert_type, level, expires_at, notes, updated_at')
      .single()
    if (error) throw new Error(error.message)
    result = data
  }

  revalidatePath('/instructor')
  return result
}

export async function addCertDocument(certId: string, url: string, fileName: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Not authenticated')

  const admin = createAdminClient()

  const { data: cert } = await admin
    .from('instructor_certs')
    .select('id')
    .eq('id', certId)
    .eq('instructor_id', user.id)
    .single()

  if (!cert) throw new Error('Cert not found or not yours')

  // Only accept values that resolve inside our own bucket — the caller could
  // otherwise store any URL, which later renders as a link for an admin.
  const storedPath = certDocPath(url)
  if (!storedPath) throw new Error('Invalid document reference')

  const { data, error } = await admin
    .from('instructor_cert_documents')
    .insert({ cert_id: certId, url: storedPath, file_name: fileName })
    .select('id, url, file_name, created_at')
    .single()

  if (error) throw new Error(error.message)

  revalidatePath('/instructor')
  return data
}

export async function deleteCertDocument(docId: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Not authenticated')

  const admin = createAdminClient()

  const { data: doc } = await admin
    .from('instructor_cert_documents')
    .select('id, cert_id, url')
    .eq('id', docId)
    .single()

  if (!doc) throw new Error('Document not found')

  const { data: cert } = await admin
    .from('instructor_certs')
    .select('id')
    .eq('id', doc.cert_id)
    .eq('instructor_id', user.id)
    .single()

  if (!cert) throw new Error('Not authorized')

  const { error } = await admin
    .from('instructor_cert_documents')
    .delete()
    .eq('id', docId)

  if (error) throw new Error(error.message)

  // Delete from storage (handles both bare paths and legacy public URLs).
  const storagePath = certDocPath(doc.url)
  if (storagePath) {
    await admin.storage.from(CERT_BUCKET).remove([storagePath])
  }

  revalidatePath('/instructor')
}

export async function updateProfile({
  email, phone, emergency_name, emergency_relationship, emergency_phone,
  home_address, size_shirt, size_pants, size_gloves, size_hat, size_shoes, size_harness,
}: ProfileFormValues) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Not authenticated')

  const { error } = await createAdminClient()
    .from('profiles')
    .update({
      email: email || null,
      phone: phone ? normalizePhone(phone) : null,
      emergency_name: emergency_name || null,
      emergency_relationship: emergency_relationship || null,
      emergency_phone: emergency_phone ? normalizePhone(emergency_phone) : null,
      home_address: home_address.trim() || null,
      size_shirt:   size_shirt.trim()   || null,
      size_pants:   size_pants.trim()   || null,
      size_gloves:  size_gloves.trim()  || null,
      size_hat:     size_hat.trim()     || null,
      size_shoes:   size_shoes.trim()   || null,
      size_harness: size_harness.trim() || null,
    })
    .eq('id', user.id)

  if (error) throw new Error(error.message)
  revalidatePath('/instructor')
}

/** The address you sign in with, chosen from the ones already on your record.
    Moving it moves the account: the next code goes to the new address and the
    old one stops working. */
export async function setMySignInAddress(address: string): Promise<ActionRefusal | void> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Not authenticated')

  const refusal = await setSignInAddress(createAdminClient(), user.id, address)
  if (refusal) return refusal
  revalidatePath('/instructor')
}

export async function updateInstructorProfile(formData: FormData) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Not authenticated')

  const admin = createAdminClient()
  const { data: instructor } = await admin
    .from('instructors')
    .select('id, avatar')
    .eq('profile_id', user.id)
    .single()

  if (!instructor) throw new Error('No instructor record linked to this account')

  const bio = (formData.get('bio') as string) || null
  const photo = formData.get('photo') as File | null
  const avatarPosition = ((formData.get('avatar_position') as string) || '').trim() || null
  const avatarScale = ((formData.get('avatar_scale') as string) || '').trim() || null

  let avatar = instructor.avatar

  if (photo && photo.size > 0) {
    const ext = photo.name.split('.').pop()?.toLowerCase() ?? 'jpg'
    const storageKey = `${instructor.id}.${ext}`
    const bytes = await photo.arrayBuffer()

    const { error: uploadError } = await admin.storage
      .from('instructor-photos')
      .upload(storageKey, bytes, { contentType: photo.type, upsert: true })

    if (uploadError) throw new Error(`Photo upload failed: ${uploadError.message}`)

    const { data: { publicUrl } } = admin.storage.from('instructor-photos').getPublicUrl(storageKey)
    avatar = publicUrl
  }

  const { error } = await admin
    .from('instructors')
    .update({ bio, avatar, avatar_position: avatarPosition, avatar_scale: avatarScale })
    .eq('id', instructor.id)

  if (error) throw new Error(error.message)
  revalidatePath('/instructor')
}

// Whether this instructor's courses are added to their Google Calendar as
// invitations. Off for anyone who subscribes to the shared course calendars —
// an accepted invite would show them the same course twice.
export async function updateCalendarInvites(formData: FormData) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Not authenticated')

  const { error } = await createAdminClient()
    .from('instructors')
    .update({ calendar_invites: formData.get('calendar_invites') === 'on' })
    .eq('profile_id', user.id)

  if (error) throw new Error(error.message)
  revalidatePath('/instructor')
}

// What the students on your courses can see of you.
//
// Both default to what the system did before anybody was asked: the email on,
// because the domain rule already showed it, and the phone off, because a
// personal mobile is nobody's to hand out. Ticking the email box on an
// address that is not ours does nothing — the rule in lib/contacts is in
// front of this, and the form disables the box for the same reason.
export async function updateStudentContact(formData: FormData) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Not authenticated')

  const { error } = await createAdminClient()
    .from('instructors')
    .update({
      show_email: formData.get('show_email') === 'on',
      show_phone: formData.get('show_phone') === 'on',
    })
    .eq('profile_id', user.id)

  if (error) throw new Error(error.message)
  revalidatePath('/instructor')
}

// Which new courses land in an admin's inbox.
//
// The form posts the boxes that are ticked; what gets stored is the ones that
// aren't. That inversion is the whole point — a saved list of wanted
// disciplines is a snapshot of the day it was saved, and the next discipline
// we add would arrive muted for every admin who had ever opened this page.
// Stored as mutes, a new discipline is on until somebody says otherwise.
//
// Clearing a whole row stores every value in it, which is how alerts go off.
export async function updateCourseAlerts(formData: FormData) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Not authenticated')

  const adminClient = createAdminClient()
  const { data: profile } = await adminClient
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .single()
  if (profile?.role !== 'admin') throw new Error('Not authorized')

  const wantedDisciplines = formData.getAll('disciplines') as string[]
  const wantedSectors = formData.getAll('sectors') as string[]

  const { error } = await adminClient
    .from('instructors')
    .update({
      course_alert_muted_disciplines: CAPABILITY_ORDER.filter((c) => !wantedDisciplines.includes(c)),
      course_alert_muted_sectors: ALERT_SECTORS.filter((s) => !wantedSectors.includes(s)),
    })
    .eq('profile_id', user.id)

  if (error) throw new Error(error.message)
  revalidatePath('/instructor')
}

export async function deleteCert(id: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Not authenticated')

  const { error } = await createAdminClient()
    .from('instructor_certs')
    .delete()
    .eq('id', id)
    .eq('instructor_id', user.id)

  if (error) throw new Error(error.message)
  revalidatePath('/instructor')
}

// ─── The schedule you share outside the company ─────────────────────────────
//
// Two writes to the same column. Making a link and replacing one are the same
// act — a fresh secret — and the only thing that can be done to a URL already
// in someone else's calendar app is to stop answering it.

export async function setScheduleLink() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Not authenticated')

  const { error } = await createAdminClient()
    .from('instructors')
    .update({ schedule_token: crypto.randomUUID() })
    .eq('profile_id', user.id)

  if (error) throw new Error(error.message)
  revalidatePath('/instructor')
}

export async function clearScheduleLink() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Not authenticated')

  const { error } = await createAdminClient()
    .from('instructors')
    .update({ schedule_token: null })
    .eq('profile_id', user.id)

  if (error) throw new Error(error.message)
  revalidatePath('/instructor')
}
