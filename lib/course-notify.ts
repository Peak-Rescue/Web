import type { SupabaseClient } from '@supabase/supabase-js'
import { crewPlanOf, crewPlanSummary, roleLabel } from '@/lib/staffing-roles'
import { CAPABILITY_ORDER } from '@/lib/capabilities'
import { slotsToStaff } from '@/lib/course-readiness'

/** Who an update is for. The audience also decides who can see it on the page:
    emailing only the crew while the words sit where the students are reading
    would be worse than not sending at all. */
export type UpdateAudience = 'students' | 'instructors' | 'everyone'

/** How many inboxes each choice of audience reaches, you excepted. */
export type NotifyCounts = { students: number; instructors: number; everyone: number }

// Counted by address and never by head: an instructor who is also enrolled is
// one inbox, and your own doesn't count because the poster is never emailed
// their own post. `everyone` is its own union for exactly that reason — adding
// the two groups would double-count that person.
//
// One definition, because the number is a promise made before something that
// can't be taken back: the button says "emails 10 people" on two different
// screens and they had better agree with each other and with what goes out.
export function countAddresses(
  emails: (string | null | undefined)[],
  excludeEmail: string | null
): Set<string> {
  const mine = excludeEmail?.trim().toLowerCase() ?? null
  return new Set(
    emails
      .map((e) => e?.trim().toLowerCase())
      .filter((e): e is string => Boolean(e) && e !== mine)
  )
}

export function notifyCountsFrom(
  studentEmails: (string | null | undefined)[],
  crewEmails: (string | null | undefined)[],
  excludeEmail: string | null
): NotifyCounts {
  const students = countAddresses(studentEmails, excludeEmail)
  const crew = countAddresses(crewEmails, excludeEmail)
  return {
    students: students.size,
    instructors: crew.size,
    everyone: new Set([...students, ...crew]).size,
  }
}

/** The same counts for a caller that hasn't already loaded the roster — the
    admin course editor, which knows the course but not its addresses. */
export async function courseNotifyCounts(
  admin: SupabaseClient,
  instanceId: string,
  excludeEmail: string | null
): Promise<NotifyCounts> {
  const [{ data: enrollments }, { data: crew }] = await Promise.all([
    admin.from('enrollments').select('profiles(email)').eq('instance_id', instanceId),
    admin.from('instance_instructors').select('instructors(email)').eq('instance_id', instanceId),
  ])
  return notifyCountsFrom(
    ((enrollments ?? []) as unknown as { profiles: { email: string | null } | null }[]).map((e) => e.profiles?.email),
    ((crew ?? []) as unknown as { instructors: { email: string | null } | null }[]).map((c) => c.instructors?.email),
    excludeEmail
  )
}

/** Whether a course is real enough to email the crew about a change to it.
    A tentative or quoted course is a proposal: its dates move as the client
    talks, and mailing every move trains people to ignore the ones that
    matter. Nothing goes out about a change until the course is confirmed —
    up to then the portal page is the record, and anyone staffed early can
    read it there.

    `completed` counts too: a course that already ran was confirmed once, and
    a correction to it after the fact is still news to the people who worked
    it. */
export function announcesChanges(status: string | null | undefined): boolean {
  return status === 'confirmed' || status === 'completed'
}

// ─── Date changes ────────────────────────────────────────────────────────────

// Everyone planning around a course's dates: the crew, and anybody who said
// they were interested and is not on it yet. They plan travel and time off
// around these dates, and the calendar event changes under them silently:
// the sync never emails, precisely so the announcement can.
//
// Whatever the status. Tentative ones were left out once so a client making
// up their mind did not mean a mail per slide, but somebody who has set the
// days aside wants to hear when they move, tentative or not.
export async function dateChangeRecipients(
  admin: SupabaseClient,
  instanceId: string
): Promise<{ crew: string[]; interested: { token: string; name: string; email: string }[] }> {
  const [{ data: crewRows }, { data: keen }] = await Promise.all([
    admin.from('instance_instructors').select('instructor_id, instructors(email)').eq('instance_id', instanceId),
    admin
      .from('course_interest_invites')
      .select('instructor_id, token, instructors(name, email)')
      .eq('instance_id', instanceId)
      .eq('interested', true),
  ])
  const crew = (crewRows ?? [])
    .map((a) => (a.instructors as unknown as { email: string | null } | null)?.email)
    .filter((e): e is string => Boolean(e))
  const onCrew = new Set((crewRows ?? []).map((r) => r.instructor_id))
  const interested = (keen ?? [])
    .filter((r) => !onCrew.has(r.instructor_id))
    .map((r) => ({ token: r.token as string, ...(r.instructors as unknown as { name: string; email: string | null }) }))
    .filter((r): r is { token: string; name: string; email: string } => Boolean(r.email))
  return { crew, interested }
}

/** How many inboxes the date-change email would reach — the number on its
    button. Counted from the same list the email is sent to, so the two
    cannot disagree. */
export async function dateChangeAudience(
  admin: SupabaseClient,
  instanceId: string
): Promise<number> {
  const { crew, interested } = await dateChangeRecipients(admin, instanceId)
  return new Set([...crew, ...interested.map((p) => p.email)].map((e) => e.toLowerCase())).size
}

// ─── New-course alerts to admins ─────────────────────────────────────────────

/** Whether one admin's boxes cover one course.

    Held as what they have *un*ticked, so an empty mute list is a full inbox —
    which is what a new admin, and a newly added discipline, both need to be.
    Sector and discipline are separate gates and both have to pass: unticking
    Military means a military canyon course is not yours even though Canyon is
    still ticked.

    A course tagged with no discipline at all — an internal planning day, an
    untagged custom — has nothing for the discipline gate to weigh, so it goes
    to everyone who hasn't muted the lot. Hiding it behind a discipline nobody
    claimed would make it reachable by no setting at all. */
export function courseMatchesAlertPrefs(
  course: { disciplines: string[]; sector: 'military' | 'civilian' },
  muted: { disciplines: string[]; sectors: string[] }
): boolean {
  if (muted.sectors.includes(course.sector)) return false

  // Unticking every discipline is how an admin turns alerts off, so it has to
  // silence the untagged courses too — otherwise "all boxes clear" still
  // leaks the internal days, and there is no box left to stop them with.
  const allMuted = CAPABILITY_ORDER.every((c) => muted.disciplines.includes(c))
  if (allMuted) return false
  if (course.disciplines.length === 0) return true

  return course.disciplines.some((d) => !muted.disciplines.includes(d))
}

/** Email the admins who asked to hear about it that a course now exists.

    Deliberately unconditional on status: `announcesChanges` keeps tentative
    churn away from the crew, and this is the opposite audience. A course is
    news to an admin at the moment it is written down, and most of them start
    tentative.

    Best-effort like every other portal send — creating a course must not fail
    because Resend is down. The creator is never emailed their own course. */
export async function emailAdminsNewCourse(
  admin: SupabaseClient,
  instanceId: string,
  createdByUserId: string
): Promise<void> {
  try {
    if (!process.env.RESEND_API_KEY) return

    const { courseShortName } = await import('@/lib/courses')
    const { courseCapabilityCategories, courseSector, CAPABILITY_META } = await import('@/lib/capabilities')
    const { sendMail } = await import('@/lib/mailer')

    const { data: course } = await admin
      .from('course_instances')
      .select('ref_number, course_type, course_category, custom_title, custom_categories, status, internal, client_name, location, starts_at, ends_at, max_students, instructor_slots, lead_slots, assist_slots, shadow_slots, notes')
      .eq('id', instanceId)
      .single()
    if (!course) return

    const { data: creator } = await admin
      .from('profiles')
      .select('first_name, last_name, email')
      .eq('id', createdByUserId)
      .maybeSingle()
    const addedBy = creator
      ? [creator.first_name, creator.last_name].filter(Boolean).join(' ').trim() || creator.email
      : null

    const disciplines = courseCapabilityCategories(course.course_type, course.custom_categories)
    const sector = courseSector(course.course_category)

    // Admins only, and never the person who just clicked Create. The prefs
    // live on the instructor row because that is the record the profile page
    // edits; every admin has one.
    const { data: rows } = await admin
      .from('instructors')
      .select('email, profile_id, course_alert_muted_disciplines, course_alert_muted_sectors, profiles!inner(role, email)')
      .eq('profiles.role', 'admin')

    type Row = {
      email: string | null
      profile_id: string | null
      course_alert_muted_disciplines: string[] | null
      course_alert_muted_sectors: string[] | null
      profiles: { role: string; email: string | null } | null
    }

    const recipients = [
      ...new Set(
        ((rows ?? []) as unknown as Row[])
          .filter((r) => r.profile_id !== createdByUserId)
          .filter((r) =>
            courseMatchesAlertPrefs(
              { disciplines, sector },
              {
                disciplines: r.course_alert_muted_disciplines ?? [],
                sectors: r.course_alert_muted_sectors ?? [],
              }
            )
          )
          .map((r) => (r.email ?? r.profiles?.email)?.trim().toLowerCase())
          .filter((e): e is string => Boolean(e))
      ),
    ]
    if (recipients.length === 0) return

    const fmt = (d: string) =>
      new Date(`${d}T00:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
    const when = course.starts_at
      ? course.ends_at && course.ends_at !== course.starts_at
        ? `${fmt(course.starts_at)} – ${fmt(course.ends_at)}`
        : fmt(course.starts_at)
      : 'dates TBD'

    const name = courseShortName(course.course_type, course.custom_title)
    const ref = course.ref_number ? `PR-${String(course.ref_number).padStart(4, '0')}` : null
    const site = process.env.NEXT_PUBLIC_SITE_URL || 'https://peak-rescue.com'

    // The status is in the subject because it is the thing that decides
    // whether this needs anyone's attention today.
    await sendMail({
      from: 'Peak Rescue Portal <noreply@peak-rescue.com>',
      to: recipients,
      subject: `New ${course.status} course — ${name} (${when})`,
      text: [
        addedBy ? `${addedBy} added a course to the portal.` : `A course has been added to the portal.`,
        '',
        `Course: ${name}${ref ? ` · ${ref}` : ''}`,
        `Status: ${course.status}${course.internal ? ' · internal' : ''}`,
        `Dates: ${when}`,
        addedBy ? `Added by: ${addedBy}` : null,
        course.client_name ? `Client: ${course.client_name}` : null,
        course.location ? `Location: ${course.location}` : null,
        `Sector: ${sector}`,
        disciplines.length > 0
          ? `Disciplines: ${disciplines.map((d) => CAPABILITY_META[d].label).join(', ')}`
          : null,
        course.max_students ? `Students: up to ${course.max_students}` : null,
        // People, not instructor days: a course planned for 1.5 instructors is
        // asking two of us to put a hand up.
        crewPlanSummary(crewPlanOf(course))
          ? `Crew: ${crewPlanSummary(crewPlanOf(course))}`
          : course.instructor_slots
            ? `Instructors needed: ${slotsToStaff(course.instructor_slots)}`
            : null,
        course.notes ? `\nNotes: ${course.notes}` : null,
        '',
        `Open it: ${site}/admin/courses/${instanceId}`,
        '',
        `You are getting this because of your new-course alert settings. Change what you hear about at ${site}/instructor.`,
      ].filter((l): l is string => l !== null).join('\n'),
    })
  } catch (e) {
    console.error('New-course admin alert failed:', e)
  }
}

/** Tells somebody their seat on a course changed, and what it now pays.
 *
 *  Called from every path that can move an existing person between seats, and
 *  there are three: the select on the crew row, a re-assign through the assign
 *  form (its upsert overwrites the role), and adding somebody as a guest who
 *  turns out to be on the course already. The first was the obvious one; the
 *  other two would have changed a wage in silence, which is the whole thing
 *  this exists to stop.
 *
 *  The rate is in the letter because the rate is the reason the letter exists:
 *  naming the seat and leaving the money to be inferred would be the same
 *  silence in a longer sentence. Left out for anybody whose course days are not
 *  paid on top of anything else — a salaried lead with no day pay — because
 *  quoting them an hourly would be worse than quoting them nothing.
 *
 *  Best-effort, like every other notice here: the change is saved either way. */
export async function notifyRoleChange(
  admin: SupabaseClient,
  instanceId: string,
  instructorId: string,
  from: string,
  to: string
) {
  try {
    const [{ data: instructor }, { data: inst }, { data: rates }, { data: own }] = await Promise.all([
      admin.from('instructors').select('name, email, paid_for_days').eq('id', instructorId).single(),
      admin
        .from('course_instances')
        .select('course_type, custom_title, client_name, starts_at, ends_at')
        .eq('id', instanceId)
        .single(),
      admin.from('pay_field_rates').select('hourly, role').eq('active', true),
      // A rate typed for them on this course beats the seat's standing one —
      // the same precedence the actuals use, so the letter cannot quote a number
      // the course will not pay.
      admin
        .from('course_pay_rates')
        .select('field_hourly')
        .eq('instance_id', instanceId)
        .eq('instructor_id', instructorId)
        .maybeSingle(),
    ])
    if (!instructor?.email || !inst) return

    const seatRate = (rates ?? []).find((r) => r.role === to)?.hourly ?? null
    const hourly = instructor.paid_for_days === false ? null : own?.field_hourly ?? seatRate

    const { courseShortName } = await import('@/lib/courses')
    const { sendMail } = await import('@/lib/mailer')
    const courseName = courseShortName(inst.course_type, inst.custom_title)
    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://peak-rescue.com'
    const dates = inst.starts_at
      ? `${inst.starts_at}${inst.ends_at && inst.ends_at !== inst.starts_at ? ` – ${inst.ends_at}` : ''}`
      : 'dates TBD'

    await sendMail({
      from: 'Peak Rescue Portal <noreply@peak-rescue.com>',
      to: [instructor.email],
      subject: `Your role on ${courseName} changed — now ${roleLabel(to).toLowerCase()}`,
      text: [
        `${instructor.name}, your role on ${courseName} has changed from ${roleLabel(from).toLowerCase()} to ${roleLabel(to).toLowerCase()}.`,
        hourly !== null ? `That role pays $${Number(hourly)} an hour in the field.` : null,
        '',
        `Course: ${courseName}${inst.client_name ? ` · ${inst.client_name}` : ''}`,
        `Dates: ${dates}`,
        '',
        `If that is not what you agreed to, reply and tell us.`,
        '',
        `Course details and tasks: ${siteUrl}/portal/${instanceId}`,
      ].filter((l): l is string => l !== null).join('\n'),
    })
  } catch (e) {
    console.error('Role-change email failed:', e)
  }
}

/** Tells somebody they are no longer on a course.
 *
 *  Being put on a course has always sent a letter, and being taken off it sent
 *  nothing: the course simply vanished from their portal and their calendar,
 *  and they found out by noticing. Somebody who has turned down other work for
 *  those days needs to hear it the same way they heard they had them.
 *
 *  Not for a cancelled course — the cancellation letter already said it — and
 *  never for somebody stepping off a meeting themselves. Best-effort: the
 *  removal stands either way. */
export async function notifyRemoval(
  admin: SupabaseClient,
  instanceId: string,
  instructorId: string
) {
  try {
    if (!process.env.RESEND_API_KEY) return
    const [{ data: instructor }, { data: inst }] = await Promise.all([
      admin.from('instructors').select('name, email').eq('id', instructorId).single(),
      admin
        .from('course_instances')
        .select('course_type, custom_title, client_name, location, starts_at, ends_at, status')
        .eq('id', instanceId)
        .single(),
    ])
    if (!instructor?.email || !inst || inst.status === 'cancelled') return

    const { courseShortName } = await import('@/lib/courses')
    const { sendMail } = await import('@/lib/mailer')
    const courseName = courseShortName(inst.course_type, inst.custom_title)
    const dates = inst.starts_at
      ? `${inst.starts_at}${inst.ends_at && inst.ends_at !== inst.starts_at ? ` – ${inst.ends_at}` : ''}`
      : 'dates TBD'

    await sendMail({
      from: 'Peak Rescue Portal <noreply@peak-rescue.com>',
      to: [instructor.email],
      subject: `You're no longer on ${courseName} (${dates})`,
      text: [
        `${instructor.name}, you have been taken off this course:`,
        '',
        `Course: ${courseName}${inst.client_name ? ` · ${inst.client_name}` : ''}`,
        `Dates: ${dates}`,
        inst.location ? `Location: ${inst.location}` : null,
        '',
        'It has been removed from your upcoming courses in the portal, and from your calendar.',
        '',
        'If that is not what you expected, reply and ask.',
      ].filter((l): l is string => l !== null).join('\n'),
    })
  } catch (e) {
    console.error('Removal email failed:', e)
  }
}
