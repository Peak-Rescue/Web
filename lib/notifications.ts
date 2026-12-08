// Automated reminder emails.
//
// Two reminders live here:
//   1. Medical-cert gaps — an instructor staffed on a course whose medical
//      cert (CPR/WFR/EMT/other EMS) will be expired by the course's last day
//      is told to update it in the portal. Fires at assignment time
//      (sendAssignmentCertAlert) and from the cron sweep (runCertSweep).
//      Discipline certs are deliberately out of scope: medical certs apply to
//      every course we run, so no course-type mapping is needed.
//   2. ADP hours — instructors who worked during the pay period ending on an
//      "hours due" date (read from the Peak Rescue admin Google calendar) get
//      a reminder to upload their hours (runHoursReminders).
//
// Every send is claimed in notification_log first, so retried cron runs and
// overlapping entry points can't double-email anyone. All entry points are
// best-effort and never throw — a reminder must never break a portal write.

import { type createAdminClient } from '@/lib/supabase/admin'
import { CERT_GROUPS, CERT_META, type CertType } from '@/lib/certs'
import { courseShortName, isSession, sessionTimeLabel } from '@/lib/courses'
import { meetingAudience } from '@/lib/meetings'
import {
  findCalendarDrift,
  listUpcomingEvents,
  syncCourseCalendar,
  type CalendarDrift,
} from '@/lib/google-calendar'
import { sendMail } from '@/lib/mailer'
import { dayShift } from '@/lib/courses'
import { weekStart } from '@/lib/pay'
import { todayHere } from '@/lib/course-clock'
import {
  PERSONAL_KIT_COLUMNS,
  missingPersonalKit,
  type PersonalKit,
} from '@/lib/profile-sizes'

type Admin = ReturnType<typeof createAdminClient>

const MEDICAL_CERTS = CERT_GROUPS.find((g) => g.id === 'medical')!.certs

const FROM = 'Peak Rescue Portal <noreply@peak-rescue.com>'

function siteUrl(): string {
  return process.env.NEXT_PUBLIC_SITE_URL || 'https://peak-rescue.com'
}

// The office clock: these go out from Colorado about work spread across a
// dozen timezones, and read from UTC a nightly reminder fires on what is still
// yesterday evening here.
function todayISO(): string {
  return todayHere()
}

function addDaysISO(iso: string, days: number): string {
  return dayShift(iso, days)
}

function friendlyDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })
}

async function sendEmail(to: string, subject: string, text: string): Promise<boolean> {
  if (!process.env.RESEND_API_KEY) return false
  const { error } = await sendMail({ from: FROM, to: [to], subject, text })
  if (error) console.error(`Reminder email to ${to} failed:`, error)
  return !error
}

// Claims (kind, dedupeKey) in notification_log. True = ours to send; false =
// already sent (or the claim itself failed — skipping beats double-sending).
async function claim(admin: Admin, kind: string, dedupeKey: string): Promise<boolean> {
  const { data, error } = await admin
    .from('notification_log')
    .upsert({ kind, dedupe_key: dedupeKey }, { onConflict: 'kind,dedupe_key', ignoreDuplicates: true })
    .select('id')
  if (error) {
    console.error('notification_log claim failed:', error.message)
    return false
  }
  return (data ?? []).length > 0
}

// ─── Medical-cert gaps ──────────────────────────────────────────────────────

type CertRow = { instructor_id: string; cert_type: string; expires_at: string | null }

// Per profile, each medical cert's furthest-out expiry. `null` = a no-expiry
// row exists (treated as current); absent = cert not on file (out of scope —
// only *expired* certs trigger emails, per ops).
function bestMedicalExpiry(certs: CertRow[]): Map<string, Map<CertType, string | null>> {
  const byProfile = new Map<string, Map<CertType, string | null>>()
  for (const c of certs) {
    const per = byProfile.get(c.instructor_id) ?? new Map<CertType, string | null>()
    byProfile.set(c.instructor_id, per)
    const prev = per.get(c.cert_type as CertType)
    if (prev === null) continue
    if (c.expires_at === null || prev === undefined || c.expires_at > prev) {
      per.set(c.cert_type as CertType, c.expires_at)
    }
  }
  return byProfile
}

type CourseRef = {
  id: string
  course_type: string
  custom_title: string | null
  client_name: string | null
  starts_at: string | null
  ends_at: string | null
}

function courseLine(c: CourseRef): string {
  const name = courseShortName(c.course_type, c.custom_title)
  const dates = c.starts_at
    ? `${c.starts_at}${c.ends_at && c.ends_at !== c.starts_at ? ` – ${c.ends_at}` : ''}`
    : 'dates TBD'
  return `- ${name}${c.client_name ? ` · ${c.client_name}` : ''} (${dates})`
}

function certGapEmail(
  name: string,
  gaps: Map<CertType, string>,
  courses: CourseRef[]
): { subject: string; text: string } {
  const today = todayISO()
  const certLines = [...gaps.entries()].map(([type, exp]) => {
    const when = exp < today ? `expired ${friendlyDate(exp)}` : `expires ${friendlyDate(exp)}`
    return `- ${CERT_META[type].label} — ${when}`
  })
  return {
    subject: 'Action needed: update your medical cert in the portal',
    text: [
      `${name}, the following medical cert${gaps.size > 1 ? 's' : ''} on file will be expired by the time you're scheduled to work:`,
      '',
      ...certLines,
      '',
      `Course${courses.length > 1 ? 's' : ''} affected:`,
      ...courses.map(courseLine),
      '',
      `Please upload your renewed cert in the portal: ${siteUrl()}/instructor`,
    ].join('\n'),
  }
}

// Medical certs that will be expired by `byDate` for one profile's cert map.
function gapsFor(per: Map<CertType, string | null> | undefined, byDate: string): Map<CertType, string> {
  const gaps = new Map<CertType, string>()
  if (!per) return gaps
  for (const type of MEDICAL_CERTS) {
    const exp = per.get(type)
    if (exp != null && exp < byDate) gaps.set(type, exp)
  }
  return gaps
}

// One immediate alert on a fresh assignment. Claims this month's sweep key
// afterwards so the cron sweep doesn't repeat itself days later.
export async function sendAssignmentCertAlert(
  admin: Admin,
  instanceId: string,
  instructorId: string
): Promise<void> {
  try {
    const [{ data: instructor }, { data: course }] = await Promise.all([
      admin.from('instructors').select('name, email, profile_id').eq('id', instructorId).maybeSingle(),
      admin
        .from('course_instances')
        .select('id, course_type, custom_title, client_name, starts_at, ends_at, status')
        .eq('id', instanceId)
        .maybeSingle(),
    ])
    if (!instructor?.email || !instructor.profile_id || !course || course.status === 'cancelled') return

    const { data: certs } = await admin
      .from('instructor_certs')
      .select('instructor_id, cert_type, expires_at')
      .eq('instructor_id', instructor.profile_id)
      .in('cert_type', MEDICAL_CERTS)
    const per = bestMedicalExpiry((certs ?? []) as CertRow[]).get(instructor.profile_id)
    const byDate = course.ends_at ?? course.starts_at ?? todayISO()
    const gaps = gapsFor(per, byDate)
    if (gaps.size === 0) return

    const { subject, text } = certGapEmail(instructor.name, gaps, [course as CourseRef])
    if (await sendEmail(instructor.email, subject, text)) {
      await claim(admin, 'cert_gap', `${todayISO().slice(0, 7)}:${instructorId}`)
    }
  } catch (e) {
    console.error('Assignment cert alert failed:', e)
  }
}

// Sweeps every staffed, non-cancelled future course. Month-keyed dedupe means
// each instructor hears about a given gap at most once per calendar month.
export async function runCertSweep(admin: Admin): Promise<{ checked: number; sent: number }> {
  const today = todayISO()

  const { data: instanceRows } = await admin
    .from('course_instances')
    .select('id, course_type, custom_title, client_name, starts_at, ends_at')
    .in('status', ['tentative', 'confirmed'])
    .not('starts_at', 'is', null)
  const instances = ((instanceRows ?? []) as CourseRef[]).filter(
    (c) => (c.ends_at ?? c.starts_at!) >= today
  )
  if (instances.length === 0) return { checked: 0, sent: 0 }
  const instanceById = new Map(instances.map((c) => [c.id, c]))

  const { data: assignmentRows } = await admin
    .from('instance_instructors')
    .select('instance_id, instructor_id, instructors(name, email, profile_id)')
    .in('instance_id', instances.map((c) => c.id))
  const assignments = ((assignmentRows ?? []) as unknown as {
    instance_id: string
    instructor_id: string
    instructors: { name: string; email: string | null; profile_id: string | null } | null
  }[]).filter((a) => a.instructors?.email && a.instructors.profile_id && instanceById.has(a.instance_id))

  const profileIds = [...new Set(assignments.map((a) => a.instructors!.profile_id!))]
  if (profileIds.length === 0) return { checked: 0, sent: 0 }
  const { data: certs } = await admin
    .from('instructor_certs')
    .select('instructor_id, cert_type, expires_at')
    .in('instructor_id', profileIds)
    .in('cert_type', MEDICAL_CERTS)
  const expiryByProfile = bestMedicalExpiry((certs ?? []) as CertRow[])

  // One email per instructor covering all their affected courses.
  const byInstructor = new Map<string, typeof assignments>()
  for (const a of assignments) {
    byInstructor.set(a.instructor_id, [...(byInstructor.get(a.instructor_id) ?? []), a])
  }

  let sent = 0
  for (const [instructorId, theirs] of byInstructor) {
    const { name, email, profile_id } = theirs[0].instructors!
    const per = expiryByProfile.get(profile_id!)
    const allGaps = new Map<CertType, string>()
    const affected: CourseRef[] = []
    for (const a of theirs) {
      const course = instanceById.get(a.instance_id)!
      const gaps = gapsFor(per, course.ends_at ?? course.starts_at!)
      if (gaps.size === 0) continue
      affected.push(course)
      for (const [type, exp] of gaps) allGaps.set(type, exp)
    }
    if (affected.length === 0) continue
    if (!(await claim(admin, 'cert_gap', `${today.slice(0, 7)}:${instructorId}`))) continue

    const { subject, text } = certGapEmail(name, allGaps, affected)
    if (await sendEmail(email!, subject, text)) sent++
  }
  return { checked: byInstructor.size, sent }
}

// ─── ADP hours reminders ────────────────────────────────────────────────────

// Hours-due dates come from events titled like "Hours due" on the Peak Rescue
// admin calendar. The reminder goes out the day before (Thursday, for a
// Friday due date) to everyone staffed on a course overlapping the 14-day pay
// period ending on that date. Due-today is included only as a catch-up in
// case the previous day's cron run never fired; per-due-date dedupe keys
// guarantee each person is reminded exactly once either way.
export async function runHoursReminders(
  admin: Admin
): Promise<{ sent: number; dueDates: string[] } | { skipped: string }> {
  const calendarId = process.env.GCAL_GENERAL_CALENDAR_ID
  if (!calendarId) return { skipped: 'GCAL_GENERAL_CALENDAR_ID not set' }
  const events = await listUpcomingEvents(calendarId)
  if (events === null) return { skipped: 'admin calendar not readable' }

  const today = todayISO()
  const horizon = addDaysISO(today, 1)
  const dueDates = [
    ...new Set(
      events
        .filter((e) => /hours.*due/i.test(e.summary) && e.start >= today && e.start <= horizon)
        .map((e) => e.start)
    ),
  ]
  if (dueDates.length === 0) return { sent: 0, dueDates }

  const { data: instanceRows } = await admin
    .from('course_instances')
    .select('id, course_type, custom_title, client_name, starts_at, ends_at, status, internal, start_time')
    .neq('status', 'cancelled')
    .not('starts_at', 'is', null)
  // A meeting pays nobody, so teaching one is no reason to be reminded about hours.
  const allInstances = ((instanceRows ?? []) as (CourseRef & { status: string; internal: boolean | null; start_time: string | null })[])
    .filter((c) => !isSession(c))

  let sent = 0
  for (const dueDate of dueDates) {
    // The period the due date closes runs to the Saturday of its own week —
    // hours are wanted before payroll runs, not after the period shuts. Same
    // boundary the timesheet page draws; see lib/timesheet periodEndFromDue.
    const periodEnd = addDaysISO(weekStart(dueDate), 6)
    const periodStart = addDaysISO(periodEnd, -13)
    const worked = allInstances.filter(
      (c) => c.starts_at! <= periodEnd && (c.ends_at ?? c.starts_at!) >= periodStart
    )
    if (worked.length === 0) continue
    const instanceById = new Map(worked.map((c) => [c.id, c]))

    const { data: assignmentRows } = await admin
      .from('instance_instructors')
      .select('instance_id, instructor_id, instructors(name, email, hours_via_admin)')
      .in('instance_id', worked.map((c) => c.id))
    const assignments = ((assignmentRows ?? []) as unknown as {
      instance_id: string
      instructor_id: string
      instructors: { name: string; email: string | null; hours_via_admin: boolean } | null
    }[]).filter((a) => a.instructors?.email)

    const byInstructor = new Map<string, typeof assignments>()
    for (const a of assignments) {
      byInstructor.set(a.instructor_id, [...(byInstructor.get(a.instructor_id) ?? []), a])
    }

    const due = friendlyDate(dueDate)
    for (const [instructorId, theirs] of byInstructor) {
      if (!(await claim(admin, 'hours_due', `${dueDate}:${instructorId}`))) continue
      const { name, email, hours_via_admin } = theirs[0].instructors!
      const ok = await sendEmail(
        email!,
        `Reminder: hours due in ADP by ${due}`,
        [
          `${name}, payroll hours are due in ADP by ${due}.`,
          '',
          'Your courses this pay period:',
          ...theirs.map((a) => courseLine(instanceById.get(a.instance_id)!)),
          '',
          // ADP will not take this person's own hours; somebody else keys
          // them in. Telling them to upload would be telling them to do the
          // one thing they cannot — so they get the page that drafts the
          // days instead.
          hours_via_admin
            ? `Your days are drafted here — check them and send them on: ${siteUrl()}/instructor/hours`
            : `Please make sure your hours are uploaded to ADP by end of day ${due}.`,
        ].join('\n')
      )
      if (ok) sent++
    }
  }
  return { sent, dueDates }
}

// ─── Calendar mirror drift ──────────────────────────────────────────────────

// The Google calendars are a one-way mirror of the portal, but nothing stops
// someone deleting a course event on the Google side, and the sync only ever
// runs when that course is next saved — PR-0046 sat invisible for three weeks
// in Sept 2026 that way. So: repair it nightly, and say so. The repair is the
// ordinary sync, which revives a trashed event in place (keeping its id, and
// with it the invite links already emailed).
//
// Deleting from the Google side is not a supported way to cancel a course —
// cancel it in the portal and the event comes off properly — so the email is
// an alert about a thing that shouldn't have happened, not a receipt.
export async function runCalendarDriftSweep(
  admin: Admin
): Promise<{ checked: number; repaired: number } | { skipped: string }> {
  const report = await findCalendarDrift(admin)
  if (!report) return { skipped: 'calendar sync not configured' }
  if (report.drift.length === 0) return { checked: report.checked, repaired: 0 }

  for (const d of report.drift) await syncCourseCalendar(admin, d.instanceId)

  // One claim for the whole run, keyed by the day and what it found: a retried
  // cron run reports nothing twice, while drift that reappears tomorrow —
  // someone deleting the same event again — gets said again.
  const fingerprint = report.drift.map((d) => `${d.ref}:${d.kind}`).sort().join(',')
  if (!(await claim(admin, 'calendar_drift', `${todayISO()}:${fingerprint}`))) {
    return { checked: report.checked, repaired: report.drift.length }
  }

  const WHAT: Record<CalendarDrift['kind'], string> = {
    trashed: 'event had been deleted on the Google side (restored in place)',
    missing: 'event was gone from Google entirely (recreated)',
    'wrong-calendar': 'event was on the wrong calendar (moved)',
    absent: 'course had no event at all (created)',
  }
  const { data: admins } = await admin.from('profiles').select('email').eq('role', 'admin')
  const text = [
    `The nightly calendar check found ${report.drift.length} course${report.drift.length > 1 ? 's' : ''} whose Google event didn't match the portal, out of ${report.checked} upcoming. All have been repaired — this is a heads-up, not a to-do.`,
    '',
    ...report.drift.map(
      (d) =>
        `- ${d.ref} ${d.title}${d.starts_at ? ` (${friendlyDate(d.starts_at)})` : ''}\n  ${WHAT[d.kind]}\n  ${siteUrl()}/portal/${d.instanceId}`
    ),
    '',
    'Course events are written by the portal. If one of these needs to come off the calendar, cancel the course in the portal rather than deleting the event in Google — otherwise the nightly check will simply put it back.',
  ].join('\n')

  const subject = `Calendar mirror repaired ${report.drift.length} course${report.drift.length > 1 ? 's' : ''}`
  for (const a of admins ?? []) {
    if (a.email) await sendEmail(a.email as string, subject, text)
  }
  return { checked: report.checked, repaired: report.drift.length }
}

// ─── Meeting reminders ──────────────────────────────────────────────────────

// The day before a meeting — the Tuesday before the Wednesday class — everyone
// it is for hears that it is on: what, who is teaching, when, and where to
// call in. Only a week somebody has signed up to teach: a week with no primary
// is "no class yet", and a reminder about it would be a reminder about nothing.
// Anyone who has already said they can't make it is left off; anyone who
// hasn't answered is asked to.
export async function runMeetingReminders(admin: Admin): Promise<{ meetings: number; sent: number }> {
  const tomorrow = addDaysISO(todayISO(), 1)
  const { data: rows } = await admin
    .from('course_instances')
    .select('id, course_type, custom_title, status, internal, start_time, starts_at, ends_at, location, video_url, all_staff, instance_instructors(in_charge, topic, instructors(name))')
    .eq('starts_at', tomorrow)
    .eq('internal', true)
    .neq('status', 'cancelled')
    .not('start_time', 'is', null)

  type Row = {
    id: string; course_type: string; custom_title: string | null; status: string; internal: boolean | null
    start_time: string | null; starts_at: string | null; ends_at: string | null; location: string | null
    video_url: string | null; all_staff: boolean | null
    instance_instructors: { in_charge: boolean | null; topic: string | null; instructors: { name: string } | null }[]
  }
  const meetings = ((rows ?? []) as unknown as Row[]).filter(
    (m) => isSession(m) && m.instance_instructors.some((c) => c.in_charge)
  )

  let sent = 0
  for (const m of meetings) {
    const [audience, { data: declined }] = await Promise.all([
      meetingAudience(admin, m),
      admin.from('meeting_rsvps').select('instructor_id').eq('instance_id', m.id).eq('going', false),
    ])
    const out = new Set((declined ?? []).map((r) => r.instructor_id as string))
    const title = courseShortName(m.course_type, m.custom_title)
    const time = sessionTimeLabel(m)
    const teaching = [...m.instance_instructors]
      .sort((a, b) => Number(Boolean(b.in_charge)) - Number(Boolean(a.in_charge)))
      .map((c) => `${c.instructors?.name ?? 'Instructor'}${c.topic ? ` — ${c.topic}` : ''}`)
    const page = `${siteUrl()}/portal/${m.id}`

    for (const person of audience) {
      if (!person.email || out.has(person.id)) continue
      if (!(await claim(admin, 'meeting_reminder', `${m.id}:${person.id}`))) continue
      const ok = await sendEmail(
        person.email,
        `Tomorrow${time ? ` ${time}` : ''}: ${title}`,
        [
          `${person.name.split(' ')[0]}, a reminder that ${title} is tomorrow, ${friendlyDate(m.starts_at!)}${time ? ` at ${time} Mountain` : ''}.`,
          '',
          m.location ? `Where: ${m.location}` : null,
          `Teaching: ${teaching.join('; ')}`,
          m.video_url ? `Join by video: ${m.video_url}` : null,
          '',
          `Let us know whether you're coming: ${page}`,
        ]
          .filter((l) => l !== null)
          .join('\n')
      )
      if (ok) sent++
    }
  }
  return { meetings: meetings.length, sent }
}

// ─── Sizes and mailing address ─────────────────────────────────────────────
//
// We order uniforms and kit for the crew and mail things out, and for most of
// the staff the portal holds neither. The banner on /instructor only reaches
// somebody who opens their profile, which is exactly the people who already
// keep it current; this is the ask for everybody else.
//
// Sent on an admin's click rather than on a schedule. The gaps do not expire
// and nothing downstream breaks while they sit there, so a monthly mail about
// them would be noise — somebody decides an order is coming and asks then.

const KIT_GAP_KIND = 'kit_gap'

/** The ask, naming only what that person has actually left blank. */
export function kitGapEmail(firstName: string, missingLabels: string[]): { subject: string; text: string } {
  return {
    subject: 'Action needed: your sizes and mailing address in the portal',
    text: [
      `${firstName}, we don't have your sizes or your mailing address on file.`,
      '',
      "We use them to order your uniform and kit, and to mail things out to you, so if you'd",
      'like to get those things when they are available, please add your info in there.',
      '',
      "What we're missing:",
      '',
      ...missingLabels.map((l) => `- ${l}`),
      '',
      'Write them however they come — "32-30, medium" and "W\'s 8.5 / M\'s 7" are perfectly',
      'good answers. Brands size harnesses differently, so give yours however it is labelled.',
      "Anything you're unsure of, leave blank.",
      '',
      `It takes a minute here: ${siteUrl()}/instructor`,
    ].join('\n'),
  }
}

type KitGapRow = {
  id: string
  first_name: string | null
  last_name: string | null
  email: string | null
  role: string | null
  kit_exempt: boolean | null
} & PersonalKit

export type KitGap = {
  profileId: string
  name: string
  email: string
  missing: string[]
  /** When we last asked this person, from the ledger. Null = never. */
  lastAskedAt: string | null
  /** We have stopped asking them. Still listed, so the decision can be undone
      in the same place it was made. */
  exempt: boolean
}

/** Who we would write to, what each is missing, and when we last asked them.
    Reads only — the page calls this to decide what the button should say. */
export async function findKitGaps(admin: Admin): Promise<KitGap[]> {
  const [{ data }, { data: log }] = await Promise.all([
    admin
      .from('profiles')
      .select(`id, first_name, last_name, email, role, kit_exempt, ${PERSONAL_KIT_COLUMNS.join(', ')}`)
      .neq('role', 'student'),
    admin.from('notification_log').select('dedupe_key, sent_at').eq('kind', KIT_GAP_KIND),
  ])

  // dedupe_key is `${profileId}:${month}`; keep the most recent per person.
  const lastAsked = new Map<string, string>()
  for (const row of (log ?? []) as { dedupe_key: string; sent_at: string }[]) {
    const profileId = row.dedupe_key.split(':')[0]
    const seen = lastAsked.get(profileId)
    if (!seen || row.sent_at > seen) lastAsked.set(profileId, row.sent_at)
  }

  return ((data ?? []) as unknown as KitGapRow[])
    .map((p) => ({
      profileId: p.id,
      name: [p.first_name, p.last_name].filter(Boolean).join(' ').trim(),
      email: (p.email ?? '').trim(),
      missing: missingPersonalKit(p),
      lastAskedAt: lastAsked.get(p.id) ?? null,
      exempt: Boolean(p.kit_exempt),
    }))
    .filter((p) => p.email && p.missing.length > 0)
}

/** The ones we have stopped asking. Kept in front of whoever opens the panel
    so writing somebody off is a decision with a way back, not a trapdoor. */
export function kitGapsExempt(gaps: KitGap[]): KitGap[] {
  return gaps.filter((g) => g.exempt)
}

/** Still owed, and still being asked for. */
export function kitGapsAsked(gaps: KitGap[]): KitGap[] {
  return gaps.filter((g) => !g.exempt)
}

/** Writes to everybody on the list, every time it is called.
 *
 *  There is deliberately no cooling-off period. A fixed one is a guess about
 *  a question only the person clicking can answer — an order going in next
 *  week is worth a second ask on Thursday, and nothing else is worth one for
 *  months. What stops an accidental re-send is the panel showing when each
 *  person was last asked, in front of the button, rather than the app
 *  refusing and leaving somebody to wonder why nothing happened.
 *
 *  Every send is logged, so "when did we last ask" always has an answer. */
export async function sendKitGapEmails(
  admin: Admin
): Promise<{ sent: number; failed: number }> {
  const people = kitGapsAsked(await findKitGaps(admin))

  let sent = 0, failed = 0
  for (const person of people) {
    const firstName = person.name.split(' ')[0] || 'Hi'
    const { subject, text } = kitGapEmail(firstName, person.missing)
    if (await sendEmail(person.email, subject, text)) {
      sent++
      // History, not a lock: a unique key per send, so the ledger keeps every
      // ask rather than collapsing them into one row per period.
      await admin.from('notification_log').insert({
        kind: KIT_GAP_KIND,
        dedupe_key: `${person.profileId}:${new Date().toISOString()}`,
      })
    } else {
      failed++
    }
  }
  return { sent, failed }
}
