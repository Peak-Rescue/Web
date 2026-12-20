// Who may read a course's material, asked once.
//
// The portal page works this out for itself because it needs the answer in
// several shades — admin, instructor, enrolled, previewing-as. A download
// route only needs the yes or no plus "is this person staff", which decides
// whether the instructor-audience documents are theirs to have.

import type { SupabaseClient } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'

export type CourseAccess = { allowed: boolean; isStaff: boolean }

/** Whether a link handed out for a course has run out of time.
 *
 *  A null expiry is a link that never expires, which is what "no date" has
 *  always meant at every call site. Lives here rather than being written out
 *  at each of them: the invite page, the join action behind it and the waiver
 *  link all ask the same question, and a page asking it inline is a component
 *  reading the clock mid-render, which React now flags — the answer depends on
 *  when you ask, so it does not belong in a render body. */
export function courseTokenHasExpired(expiresAt: string | null | undefined): boolean {
  if (!expiresAt) return false
  return new Date(expiresAt).getTime() < Date.now()
}

export async function courseAccess(
  admin: SupabaseClient,
  userId: string,
  instanceId: string
): Promise<CourseAccess> {
  const [{ data: profile }, { data: assignment }, { data: enrollment }] = await Promise.all([
    admin.from('profiles').select('role').eq('id', userId).single(),
    admin
      .from('instance_instructors')
      .select('id, instructors!inner(profile_id)')
      .eq('instance_id', instanceId)
      .eq('instructors.profile_id', userId)
      .maybeSingle(),
    admin.from('enrollments').select('id').eq('instance_id', instanceId).eq('user_id', userId).maybeSingle(),
  ])

  const isStaff = profile?.role === 'admin' || !!assignment
  return { allowed: isStaff || !!enrollment, isStaff }
}

export async function isAdmin(admin: SupabaseClient, userId: string): Promise<boolean> {
  const { data } = await admin.from('profiles').select('role').eq('id', userId).single()
  return data?.role === 'admin'
}

// Asked by the tokenized pages before they stamp viewed_at: the link's
// audience is the client, so one of us opening it is not the client opening
// it, and a forwarded quote shouldn't read as read.
export async function viewerIsAdmin(admin: SupabaseClient): Promise<boolean> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  return user ? isAdmin(admin, user.id) : false
}

// The line under the title on a printed handout: dates, then where, then who
// it's for. A template has no course behind it, so it gets nothing. Who it's
// for is staff-only: a student's copy leaves the client (often a unit) off.
export function courseSubtitle(inst: {
  starts_at: string | null
  ends_at: string | null
  location: string | null
  client_name: string | null
}, opts: { showClient: boolean }): string | null {
  const fmt = (d: string) =>
    new Date(`${d}T00:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
  const dates = inst.starts_at
    ? inst.ends_at && inst.ends_at !== inst.starts_at
      ? `${fmt(inst.starts_at)} – ${fmt(inst.ends_at)}`
      : fmt(inst.starts_at)
    : null
  return [dates, inst.location, opts.showClient ? inst.client_name : null].filter(Boolean).join('  ·  ') || null
}

// The gate for anything the team writes onto a course from the portal: an
// update, an edit to the internal notes. Admins, and the instructors actually
// assigned to this course — a meeting point moves the morning of day two and
// the person who needs to say so is the one standing there, not whoever is at
// a desk.
//
// Lives here rather than beside one set of actions because a 'use server' file
// can only export actions, so the second caller would otherwise copy it.
export async function requireCourseStaff(instanceId: string) {
  const { createClient } = await import('@/lib/supabase/server')
  const { createAdminClient } = await import('@/lib/supabase/admin')

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Not authenticated')
  const admin = createAdminClient()

  const { data: profile } = await admin
    .from('profiles').select('role, first_name, last_name').eq('id', user.id).single()

  if (profile?.role !== 'admin') {
    const { data: assigned } = await admin
      .from('instance_instructors')
      .select('id, instructors!inner(profile_id)')
      .eq('instance_id', instanceId)
      .eq('instructors.profile_id', user.id)
      .maybeSingle()
    if (!assigned) throw new Error('Not authorized')
  }

  const name = [profile?.first_name, profile?.last_name].filter(Boolean).join(' ').trim()
  return { user, admin, authorName: name || 'Your instructor' }
}

// The gate for anything that outlives a course — the gear catalog, the content
// library, the templates every future course is built from. Sits here beside
// requireCourseStaff because the two are read together: almost every write is
// one or the other, and the pair is easier to keep honest in one place than in
// the three copies this was.
export async function requireAdminUser() {
  const { createClient } = await import('@/lib/supabase/server')
  const { createAdminClient } = await import('@/lib/supabase/admin')

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Not authenticated')
  const admin = createAdminClient()

  const { data: profile } = await admin.from('profiles').select('role').eq('id', user.id).single()
  if (profile?.role !== 'admin') throw new Error('Not authorized')
  return { user, admin }
}

// Staff of whichever course a row belongs to, where the row's course is looked
// up rather than taken from the caller.
//
// Every one of these actions receives the course id as well as the row id, and
// the two are not the same kind of fact: the row id says what to change, the
// course id was only ever passed to save a round trip on revalidation. A
// browser can send any pair it likes, so the course a row belongs to has to be
// read from the row — otherwise "staff of this course" is a check anyone can
// satisfy by naming a course they do run while pointing at a row they don't.
//
// A null course means the row belongs to no course — a template on the shelf,
// the catalog behind it — and those are admin's.
export async function requireStaffOfCourse(instanceId: string | null | undefined) {
  return instanceId ? requireCourseStaff(instanceId) : requireAdminUser()
}
