'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { after } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { contactsFromForm } from '@/lib/contacts'
import { syncCourseCalendar, removeCourseEvent } from '@/lib/google-calendar'
import { isValidRegion, venuePlaceLine } from '@/lib/regions'
import { requireAdminUser, requireCourseStaff } from '@/lib/course-access'
import { sendMail } from '@/lib/mailer'
import { announcesChanges, dateChangeRecipients, emailAdminsNewCourse, notifyRemoval, notifyRoleChange } from '@/lib/course-notify'
import { clampOffDays, dayShift, strokeOffDays, weekendSpans, type OffSpan } from '@/lib/courses'
import { todayHere } from '@/lib/course-clock'
import { assertCustomCourseTagged, courseCapabilityCategories, CAPABILITY_ORDER } from '@/lib/capabilities'
import { refuse, type ActionResult } from '@/lib/action-result'
import { classify, NEEDS_SORTING } from '@/lib/sorting'
import { moduleAudience, bucketForKind, LIBRARY_KINDS, type Venue } from '@/lib/library'
import { LIBRARY_HREF } from '@/lib/course-links'
import { type SiteOption } from '@/app/admin/schedules/types'
import { asInstanceRole, type CrewPlan } from '@/lib/staffing-roles'

const fmtLong = (d: string) =>
  new Date(d + 'T00:00:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })

// Off-day rows as spans, and back: the table stores a nullable end date, the
// arithmetic wants two dates.
function toSpans(rows: { off_date: string; end_date: string | null; travel?: boolean | null }[]): OffSpan[] {
  return rows.map((o) => ({
    from: o.off_date,
    to: o.end_date ?? o.off_date,
    ...(o.travel ? { travel: true as const } : {}),
  }))
}

function toRow(instance_id: string, b: OffSpan) {
  return {
    instance_id,
    off_date: b.from,
    end_date: b.to === b.from ? null : b.to,
    travel: Boolean(b.travel),
  }
}

// Travel is part of what makes two spans the same break, so a stroke that
// merged a travel weekend into a plain one rewrites the row rather than
// leaving it claiming nobody drives that weekend. Nothing references an
// off-day row, so losing its id costs only the delete button on screen.
const sameSpan = (a: OffSpan, b: OffSpan) =>
  a.from === b.from && a.to === b.to && Boolean(a.travel) === Boolean(b.travel)

/** Make the stored breaks say what `next` says. Rows that already say one of
    those spans are left alone — their ids are what the list on the screen
    deletes and flips, and rewriting a row nobody asked about would churn them
    for nothing. */
async function applyOffDays(
  admin: ReturnType<typeof createAdminClient>,
  instanceId: string,
  rows: { id: string; off_date: string; end_date: string | null; travel?: boolean | null }[],
  next: OffSpan[]
) {
  const wanted = [...next]
  const stale: string[] = []
  for (const r of rows) {
    const i = wanted.findIndex((k) => sameSpan(k, toSpans([r])[0]))
    if (i === -1) stale.push(r.id)
    else wanted.splice(i, 1)
  }
  if (stale.length > 0) {
    const { error } = await admin.from('instance_off_days').delete().in('id', stale)
    if (error) throw new Error(error.message)
  }
  if (wanted.length > 0) {
    const { error } = await admin
      .from('instance_off_days')
      .insert(wanted.map((b) => toRow(instanceId, b)))
    if (error) throw new Error(error.message)
  }
}

function dateRange(starts: string | null, ends: string | null): string {
  if (!starts) return 'dates TBD'
  return ends && ends !== starts ? `${fmtLong(starts)} – ${fmtLong(ends)}` : fmtLong(starts)
}

// Every instructor staffed on a course, for the emails the portal sends about
// it. Not the calendar guest list — someone who has turned calendar invites
// off still needs to hear that their course moved.
async function assignedEmails(
  admin: ReturnType<typeof createAdminClient>,
  instanceId: string
): Promise<string[]> {
  const { data } = await admin
    .from('instance_instructors')
    .select('instructors(email)')
    .eq('instance_id', instanceId)
  return (data ?? [])
    .map((a) => (a.instructors as unknown as { email: string | null } | null)?.email)
    .filter((e): e is string => Boolean(e))
}

// A course stops existing in two ways: cancelled (the row stays, marked) or
// deleted outright. The instructors staffed on it can't tell the difference
// and don't need to — either way it's off their schedule.
async function emailCourseOff(
  recipients: string[],
  course: {
    courseName: string
    client_name: string | null
    location: string | null
    when: string
  }
) {
  if (recipients.length === 0 || !process.env.RESEND_API_KEY) return
  try {
    await sendMail({
      from: 'Peak Rescue Portal <noreply@peak-rescue.com>',
      to: recipients,
      subject: `Cancelled — ${course.courseName} (${course.when})`,
      text: [
        `The following course has been cancelled:`,
        '',
        `Course: ${course.courseName}${course.client_name ? ` · ${course.client_name}` : ''}`,
        `Dates: ${course.when}`,
        course.location ? `Location: ${course.location}` : null,
        '',
        'It has been removed from your upcoming courses in the portal, and from your calendar. Any open tasks for it no longer need to be done.',
      ].filter((l): l is string => l !== null).join('\n'),
    })
  } catch (e) {
    console.error('Course cancellation email failed:', e)
  }
}

function toSlugPart(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

async function generateSlug(
  parts: (string | null | undefined)[],
  // The course being renamed holds the slug it is trying to keep, so without
  // this it collides with itself and every save appends another -1.
  excludeId?: string,
): Promise<string> {
  const admin = createAdminClient()
  const base = parts.filter(Boolean).map(p => toSlugPart(p!)).filter(Boolean).join('-')

  // Check for collisions and append suffix if needed
  let candidate = base
  let attempt = 0
  while (true) {
    const { data } = await admin.from('course_instances').select('id').eq('slug', candidate).maybeSingle()
    if (!data || data.id === excludeId) return candidate
    attempt++
    candidate = `${base}-${attempt}`
  }
}

// The slug was written once at creation and never again, so changing the course
// type, client, location or dates afterwards left it describing a course that
// no longer exists — a canyoneering course in Maui still reading
// "jungle-mobility-131-rqs-maui". Nothing resolves by slug (every route uses
// the id, and the only lookup is the collision check above), so it is a label,
// and a label that can lie is worse than no label.
//
// If it ever becomes a URL this has to stop: then a stable slug beats an
// accurate one, and renames need redirects.
async function resyncSlug(admin: ReturnType<typeof createAdminClient>, id: string) {
  const { data: inst } = await admin
    .from('course_instances')
    .select('slug, course_type, custom_title, client_name, location, starts_at')
    .eq('id', id)
    .single()
  if (!inst) return

  const displayName = inst.course_type === 'custom' ? (inst.custom_title ?? 'custom') : inst.course_type
  const next = await generateSlug([displayName, inst.client_name, inst.location, inst.starts_at], id)
  if (next !== inst.slug) {
    await admin.from('course_instances').update({ slug: next }).eq('id', id)
  }
}

async function requireAdmin() {
  const { user } = await requireAdminUser()
  return user
}

// Staff of the course a section belongs to, with the course read from the
// section rather than from the caller. The editor sends both — the row to
// change and the course whose pages to rebuild — and only the first of those
// is a fact about the row. Without this, "staff of this course" is a test
// anyone passes by naming a course they do run while pointing at a section
// they don't.
async function requireModuleStaff(moduleId: string) {
  const admin = createAdminClient()
  const { data } = await admin.from('course_modules').select('instance_id').eq('id', moduleId).single()
  if (!data) throw new Error('That section no longer exists')
  await requireCourseStaff(data.instance_id as string)
  return { admin, instanceId: data.instance_id as string }
}

// The same question asked of an item: its section decides.
async function requireItemStaff(itemId: string) {
  const admin = createAdminClient()
  const { data } = await admin
    .from('course_items')
    .select('module_id, course_modules(instance_id)')
    .eq('id', itemId)
    .single()
  if (!data) throw new Error('That item no longer exists')
  const mod = data.course_modules as unknown as { instance_id: string } | null
  if (!mod) throw new Error('That item no longer exists')
  await requireCourseStaff(mod.instance_id)
  return { admin, instanceId: mod.instance_id }
}

// What makes an internal course a staff session. Read only off an internal
// course: the fields are not on the form otherwise, and a client course that
// carried a start time would be drawn with one.
function sessionFromForm(formData: FormData, internal: boolean) {
  if (!internal) return { start_time: null, end_time: null, video_url: null, all_staff: false }
  const time = ((formData.get('start_time') as string) || '').trim()
  const until = ((formData.get('end_time') as string) || '').trim()
  const raw = ((formData.get('video_url') as string) || '').trim()
  // The calendar turns this into a link every instructor can click, so it is
  // held to being a web address. A pasted "meet.google.com/abc" is the common
  // case and gets its scheme; anything with another scheme is dropped.
  const url = /^https?:\/\//i.test(raw) ? raw : /^[\w-]+(\.[\w-]+)+(\/|$)/.test(raw) ? `https://${raw}` : ''
  return {
    start_time: /^\d{2}:\d{2}/.test(time) ? time.slice(0, 5) : null,
    end_time: /^\d{2}:\d{2}/.test(until) ? until.slice(0, 5) : null,
    video_url: url.slice(0, 500) || null,
    all_staff: formData.get('all_staff') !== null,
  }
}

const addDays = (ymd: string, days: number) =>
  new Date(Date.parse(`${ymd}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

// A year of Wednesdays and some slack. The cap is against a mistyped year in
// the until field, not against anything anybody would ask for.
const MAX_REPEATS = 60

/** The client a course form chose, from the client tree. There is no typed
    client any more: the name on a course is the database's copy of the tree's
    (see migration 261), so what is checked here is only that the id is a
    client rather than a sector, and `label` is how it will read. */
// The venue as a Location line, for a course saved with the box left blank.
async function venuePlace(admin: ReturnType<typeof createAdminClient>, venueId: string | null): Promise<string | null> {
  if (!venueId) return null
  const { data } = await admin.from('venues').select('name, region_code').eq('id', venueId).maybeSingle()
  return data ? venuePlaceLine(data.name as string, data.region_code as string | null) : null
}

async function chosenClient(admin: ReturnType<typeof createAdminClient>, formData: FormData) {
  const id = ((formData.get('client_id') as string) || '').trim()
  if (!id) return { client_id: null, label: null }
  const { data } = await admin.from('clients').select('is_group').eq('id', id).maybeSingle()
  if (!data || data.is_group) throw new Error('Choose a client from the list')
  const { data: label } = await admin.rpc('client_label', { cid: id })
  return { client_id: id, label: (label as string | null) ?? null }
}

export async function createInstance(formData: FormData) {
  const creator = await requireAdmin()
  const admin = createAdminClient()

  const course_category  = (formData.get('course_category') as string) || 'tactical'
  const course_type      = (formData.get('course_type') as string) || 'custom'
  const custom_title     = (formData.get('custom_title') as string) || null
  const custom_categories = course_type === 'custom' ? (formData.getAll('custom_categories') as string[]) : null
  const status           = (formData.get('status') as string) || 'tentative'
  // A job is a custom booking we are hired for: paid, so never internal, and
  // nobody enrols, so no headcount.
  const job              = course_type === 'custom' && formData.get('job') !== null
  const internal         = !job && formData.get('internal') !== null
  const regionRaw        = (formData.get('region') as string) || ''
  const region           = isValidRegion(regionRaw) ? regionRaw : null
  const venue_id         = (formData.get('venue_id') as string) || null
  // A blank Location says the venue, so nothing that prints it prints nothing.
  const location         = ((formData.get('location') as string) ?? '').trim() || await venuePlace(admin, venue_id)
  const { client_id, label: client_label } = await chosenClient(admin, formData)
  const contacts         = contactsFromForm(formData.get('contacts_json'))
  const notes            = (formData.get('notes') as string) || null
  const max_students     = !job && formData.get('max_students') ? Number(formData.get('max_students')) : null
  const crewPlan         = crewPlanFromForm(formData)
  const starts_at        = (formData.get('starts_at') as string) || null
  const session          = sessionFromForm(formData, internal)
  const repeatUntil      = internal ? (formData.get('repeat_until') as string) || null : null
  if (repeatUntil && !starts_at) throw new Error('A course that repeats needs a start date')
  // A start with no end is a one-day course. The calendars draw nothing for a
  // course without both ends, so leaving the second box empty used to make a
  // course that was on the books and on no calendar.
  const ends_at          = (formData.get('ends_at') as string) || starts_at
  // An hour belongs to a single day. A week-long course says when each day
  // starts in its schedule, and a second answer up here is one to disagree
  // with it.
  if (ends_at !== starts_at) Object.assign(session, { start_time: null, end_time: null })

  // A course identical to one made moments ago is a double submit, not a second
  // course. Two MARSOC jungle courses in Oahu on the same dates were created
  // three seconds apart this way, and nothing downstream noticed: the slug
  // collision quietly became a -1 suffix, and the calendar got a second event.
  //
  // Bounded by time rather than rejected outright, because running the same
  // course for the same client twice is legitimate — doing it within a minute
  // is not.
  let duplicate = admin
    .from('course_instances')
    .select('id')
    .eq('course_type', course_type)
    .eq('status', status)
    .gt('created_at', new Date(Date.now() - 60_000).toISOString())

  // eq() never matches a null column, and most of these are routinely null —
  // a custom_title on a typed course, a location not yet decided — so a null
  // has to be compared as one or the guard silently never fires.
  for (const [column, value] of [
    ['custom_title', custom_title],
    ['client_id', client_id],
    ['location', location],
    ['starts_at', starts_at],
  ] as const) {
    duplicate = value === null ? duplicate.is(column, null) : duplicate.eq(column, value)
  }

  const { data: alreadyMade } = await duplicate.limit(1).maybeSingle()
  if (alreadyMade) redirect(`/portal/${alreadyMade.id}`)

  assertCustomCourseTagged(course_type, custom_categories, internal)

  const displayName = course_type === 'custom' ? (custom_title ?? 'custom') : course_type

  // One course a week rather than one course that recurs: everything else in
  // the portal — the calendar, staffing, pay, clashes — reads a course as an
  // unbroken span of days, and a week of a standing class is a thing somebody
  // will want to rename, staff or cancel on its own.
  const weeks: number[] = [0]
  if (repeatUntil && starts_at) {
    for (let w = 1; w < MAX_REPEATS && addDays(starts_at, w * 7) <= repeatUntil; w++) weeks.push(w)
  }
  const series_id = weeks.length > 1 ? crypto.randomUUID() : null
  const occurrences: { starts_at: string | null; ends_at: string | null; slug: string }[] = []
  for (const w of weeks) {
    const start = starts_at && addDays(starts_at, w * 7)
    occurrences.push({
      starts_at: start,
      ends_at: ends_at && addDays(ends_at, w * 7),
      slug: await generateSlug([displayName, client_label, location, start]),
    })
  }

  const { data: made, error } = await admin
    .from('course_instances')
    // Whoever took the call owns it until somebody says otherwise. A default
    // rather than a rule: it is right nearly every time, it is one dropdown to
    // change in Details, and the alternative — every new course landing
    // unassigned — makes the state that means "nobody is driving this" so
    // common that it stops being read.
    .insert(occurrences.map((o) => ({
      course_category, course_type, custom_title, custom_categories, status, internal, job,
      location, region, venue_id, client_id, contacts, notes, max_students,
      // The seats are what somebody typed. instructor_slots is not written here
      // or anywhere — the database computes it from these three.
      lead_slots: crewPlan.lead, assist_slots: crewPlan.assist, shadow_slots: crewPlan.shadow,
      owner_id: creator.id, created_by: creator.id,
      ...session, series_id, ...o,
    })))
    .select('id, starts_at')

  if (error) throw new Error(error.message)
  const data = [...(made ?? [])].sort((a, b) => (a.starts_at ?? '').localeCompare(b.starts_at ?? ''))[0]
  if (!data) throw new Error('The course was not created')

  // Who a meeting is for, when it is not for everyone — on every week of it.
  // The courses exist by now, so a failure here is logged rather than thrown:
  // throwing would send the form back as if nothing had been made, and the
  // list is one click to set again on the meeting's page.
  const inviteIds = internal && !session.all_staff
    ? [...new Set(formData.getAll('invite_ids') as string[])].filter(Boolean).slice(0, 500)
    : []
  if (inviteIds.length > 0) {
    const { error: inviteError } = await admin.from('meeting_invites').insert(
      (made ?? []).flatMap((row) => inviteIds.map((instructor_id) => ({ instance_id: row.id, instructor_id })))
    )
    if (inviteError) console.error('Saving the meeting invite list failed:', inviteError.message)
  }

  // One after another: twenty-five events at once is a burst Google is
  // entitled to refuse, and nobody is waiting on this.
  after(async () => {
    for (const row of made ?? []) await syncCourseCalendar(admin, row.id)
  })
  // Every status, tentative included: the crew only hears about a confirmed
  // course, but a tentative one is precisely what an admin wants early. Once
  // for a series, about its first week — the same news twenty-five times is
  // not news.
  after(() => emailAdminsNewCourse(admin, data.id, creator.id))

  redirect(`/portal/${data.id}`)
}

// The internal note on its own action, because it is no longer in the details
// form. Dates belong above it and a form can't nest, so the note left the form
// rather than updateInstanceDetails learning to write half a course — that one
// also sends the cancellation email off `status`, and a partial save with no
// status in it is not a thing it should ever have to reason about.
export async function updateInstanceNotes(id: string, formData: FormData) {
  await requireAdmin()
  const { error } = await createAdminClient()
    .from('course_instances')
    .update({ notes: ((formData.get('notes') as string) || '').trim() || null })
    .eq('id', id)
  if (error) throw new Error(error.message)
  revalidatePath(`/admin/courses/${id}`)
  revalidatePath(`/portal/${id}`)
}

export async function updateInstanceDetails(id: string, formData: FormData) {
  await requireAdmin()
  const admin = createAdminClient()

  const { data: before } = await admin
    .from('course_instances')
    .select('status')
    .eq('id', id)
    .single()

  const course_category  = (formData.get('course_category') as string) || 'tactical'
  const course_type      = (formData.get('course_type') as string) || 'custom'
  const custom_title     = (formData.get('custom_title') as string) || null
  const custom_categories = course_type === 'custom' ? (formData.getAll('custom_categories') as string[]) : null
  const status           = formData.get('status') as string
  const internal         = formData.get('internal') !== null
  const regionRaw        = (formData.get('region') as string) || ''
  const region           = isValidRegion(regionRaw) ? regionRaw : null
  const venue_id         = (formData.get('venue_id') as string) || null
  // A blank Location says the venue, so nothing that prints it prints nothing.
  const location         = ((formData.get('location') as string) ?? '').trim() || await venuePlace(admin, venue_id)
  const client_id        = formData.has('client_id') ? (await chosenClient(admin, formData)).client_id : undefined
  const contactsRaw      = formData.get('contacts_json')
  // Who to ring about the place, as opposed to about the client. Same jsonb
  // treatment, different list, and never the one a quote is sent from.
  const placeContactsRaw = formData.get('place_contacts')
  const notes            = (formData.get('notes') as string) || null
  const max_students     = formData.get('max_students') ? Number(formData.get('max_students')) : null
  const crewPlan         = crewPlanFromForm(formData)
  // Empty means nobody, which is a real answer and not a missing one.
  const owner_id = (formData.get('owner_id') as string) || null

  const { error } = await admin
    .from('course_instances')
    // Only what this form actually carried. `notes` is written by its own
    // form and has never been a field here — but it was in this list, so every
    // save of the details form read it as absent and wrote null over whatever
    // was there. A course's intake notes are the one thing on the page nobody
    // can reconstruct, and they were being deleted by editing the client name.
    //
    // Guarded field by field rather than just for notes: any field this form
    // stops carrying should stop being written, not start being erased.
    .update({
      ...(formData.has('course_type') ? { course_category, course_type, custom_title, custom_categories } : {}),
      ...(formData.has('status') ? { status, internal } : {}),
      // The session fields are only on the form while Internal is ticked.
      // Carried, they are written; a course that stops being internal gives
      // them up, or it would go on being drawn at 0900 on everyone's calendar.
      ...(formData.has('video_url')
        ? sessionFromForm(formData, internal)
        : formData.has('status') && !internal
          ? sessionFromForm(formData, false)
          : {}),
      ...(formData.has('location') ? { location } : {}),
      ...(formData.has('region') ? { region } : {}),
      ...(formData.has('venue_id') ? { venue_id } : {}),
      ...(client_id !== undefined ? { client_id } : {}),
      ...(formData.has('notes') ? { notes } : {}),
      ...(formData.has('max_students') ? { max_students } : {}),
      // The crew plan arrives as three boxes; the head count follows from them in
      // the database. Guarded on the lead box because the three always travel
      // together — a form carrying one carries all three.
      ...(formData.has('lead_slots')
        ? {
            lead_slots: crewPlan.lead,
            assist_slots: crewPlan.assist,
            shadow_slots: crewPlan.shadow,
          }
        : {}),
      ...(formData.has('owner_id') ? { owner_id } : {}),
      ...(contactsRaw !== null ? { contacts: contactsFromForm(contactsRaw) } : {}),
      ...(placeContactsRaw !== null
        ? {
            place_contacts: (() => {
              try {
                const rows = JSON.parse(String(placeContactsRaw)) as { name?: string; phone?: string; email?: string }[]
                return (Array.isArray(rows) ? rows : [])
                  .map((r) => ({
                    name: String(r.name ?? '').trim().slice(0, 120),
                    phone: String(r.phone ?? '').trim().slice(0, 40) || undefined,
                    email: String(r.email ?? '').trim().slice(0, 120) || undefined,
                  }))
                  .filter((r) => r.name)
                  .slice(0, 12)
              } catch { return [] }
            })(),
          }
        : {}),
    })
    .eq('id', id)

  if (error) throw new Error(error.message)

  await resyncSlug(admin, id)

  // Course cancelled → tell every assigned instructor (best-effort). It
  // disappears from their portal home, so silence would leave them planning
  // around a course that no longer exists. Only if it was confirmed when it
  // died: a tentative course that falls through was never on anyone's
  // calendar to take off it.
  if (status === 'cancelled' && announcesChanges(before?.status)) {
    after(async () => {
      const { courseShortName } = await import('@/lib/courses')
      const { data: dates } = await admin
        .from('course_instances')
        .select('starts_at, ends_at, client_name')
        .eq('id', id)
        .single()
      await emailCourseOff(await assignedEmails(admin, id), {
        courseName: courseShortName(course_type, custom_title),
        client_name: dates?.client_name ?? null,
        location,
        when: dateRange(dates?.starts_at ?? null, dates?.ends_at ?? null),
      })
    })
  }

  after(() => syncCourseCalendar(admin, id))

  revalidatePath(`/admin/courses/${id}`)
  revalidatePath('/admin/courses')
  revalidatePath(`/portal/${id}`)
  revalidatePath('/admin')
}

// Edit all. The weeks of a repeating session are separate courses, which is
// what lets one be renamed or cancelled alone — and what made moving the hour
// or replacing the link twenty-five edits.
//
// Takes the values off the form rather than off the saved row: the details
// form auto-saves on a delay, so the row can be a second behind what is on
// screen, and copying a stale link to every week is worse than copying none.
// Only what is the same every week travels — the invite list included. A
// week's name and crew are that week's, and a week that has already happened is left as it was.
export async function applySessionToSeries(id: string, formData: FormData): Promise<number> {
  await requireAdmin()
  const admin = createAdminClient()
  const { data: me } = await admin.from('course_instances').select('series_id').eq('id', id).single()
  if (!me?.series_id) return 0

  const { data: rows, error } = await admin
    .from('course_instances')
    .update({
      ...sessionFromForm(formData, true),
      ...(formData.has('location') ? { location: (formData.get('location') as string) || null } : {}),
    })
    .eq('series_id', me.series_id)
    .eq('internal', true)
    .neq('id', id)
    .neq('status', 'cancelled')
    .gte('ends_at', todayHere())
    .select('id')
  if (error) throw new Error(error.message)

  // Who it is for travels with the rest. The list is saved the moment it is
  // changed, unlike the form above, so the row is the truth here.
  const others = (rows ?? []).map((r) => r.id as string)
  if (others.length > 0) {
    const { data: invited } = await admin.from('meeting_invites').select('instructor_id').eq('instance_id', id)
    const { error: clearError } = await admin.from('meeting_invites').delete().in('instance_id', others)
    if (clearError) throw new Error(clearError.message)
    if ((invited ?? []).length > 0) {
      const { error: copyError } = await admin.from('meeting_invites').insert(
        others.flatMap((instance_id) => (invited ?? []).map((i) => ({ instance_id, instructor_id: i.instructor_id })))
      )
      if (copyError) throw new Error(copyError.message)
    }
  }

  after(async () => {
    for (const row of rows ?? []) await syncCourseCalendar(admin, row.id)
  })
  for (const row of rows ?? []) revalidatePath(`/portal/${row.id}`)
  revalidatePath('/admin/courses')
  revalidatePath('/admin')
  return rows?.length ?? 0
}

// Moving a course along, from the list, without opening the details form.
//
// Its own action rather than a one-field post to `updateInstanceDetails`:
// that one writes `status` and `internal` together, so a form carrying only a
// status would quietly mark every internal course a client course on the way
// past. The cancellation note and the calendar re-sync are the same ones the
// details form pays — a course cancelled from the list is cancelled.
export async function setInstanceStatus(id: string, status: string) {
  await requireAdmin()
  const admin = createAdminClient()

  if (!['tentative', 'quoted', 'confirmed', 'completed', 'cancelled'].includes(status)) {
    throw new Error('Unknown status')
  }

  const { data: before } = await admin
    .from('course_instances')
    .select('status, course_type, custom_title, client_name, location, starts_at, ends_at')
    .eq('id', id)
    .single()
  if (!before) throw new Error('Course not found')
  if (before.status === status) return

  const { error } = await admin.from('course_instances').update({ status }).eq('id', id)
  if (error) throw new Error(error.message)

  if (status === 'cancelled' && announcesChanges(before.status)) {
    after(async () => {
      const { courseShortName } = await import('@/lib/courses')
      await emailCourseOff(await assignedEmails(admin, id), {
        courseName: courseShortName(before.course_type, before.custom_title),
        client_name: before.client_name,
        location: before.location,
        when: dateRange(before.starts_at, before.ends_at),
      })
    })
  }

  after(() => syncCourseCalendar(admin, id))

  revalidatePath(`/admin/courses/${id}`)
  revalidatePath('/admin/courses')
  revalidatePath(`/portal/${id}`)
  revalidatePath('/admin')
}

// Handing a course to somebody, from the list.
//
// Its own action rather than a one-field post to `updateInstanceDetails`: the
// list has no details form to post, and the pill that opens this is a pill on
// a row, not a form field. Same reasoning as the status menu beside it.
export async function setInstanceOwner(id: string, ownerId: string | null) {
  await requireAdmin()
  const admin = createAdminClient()

  // Only an admin can be put on the hook: owning a course means being able to
  // do every step on it, and the list's whole promise is that the name on a
  // row is somebody who can act.
  if (ownerId) {
    const { data: who } = await admin.from('profiles').select('role').eq('id', ownerId).maybeSingle()
    if (who?.role !== 'admin') throw new Error('A course can only be owned by an admin')
  }

  const { error } = await admin.from('course_instances').update({ owner_id: ownerId }).eq('id', id)
  if (error) throw new Error(error.message)

  revalidatePath('/admin/courses')
  revalidatePath(`/portal/${id}`)
  revalidatePath('/admin')
}

// Quote-page hero override: only photos from the curated pool or the gallery;
// framing (position/scale) only alongside a photo, in the avatar-editor format.
export async function updateQuoteHero(id: string, formData: FormData) {
  await requireAdmin()
  const admin = createAdminClient()

  const heroRaw = (formData.get('hero_image') as string) || null
  let hero_image: string | null = null
  if (heroRaw) {
    const { HERO_CHOICES } = await import('@/lib/quote-heroes')
    if (HERO_CHOICES.some((c) => c.value === heroRaw)) {
      hero_image = heroRaw
    } else {
      const { data: galleryHit } = await admin.from('gallery_images').select('id').eq('url', heroRaw).maybeSingle()
      if (galleryHit) hero_image = heroRaw
    }
  }
  const posRaw = (formData.get('hero_position') as string) || null
  const hero_position = hero_image && posRaw && /^\d{1,3}% \d{1,3}%$/.test(posRaw) ? posRaw : null
  const scaleRaw = Number(formData.get('hero_scale'))
  const hero_scale = hero_image && Number.isFinite(scaleRaw) && scaleRaw > 1 && scaleRaw <= 3 ? String(scaleRaw) : null

  const { error } = await admin
    .from('course_instances')
    .update({ hero_image, hero_position, hero_scale })
    .eq('id', id)

  if (error) throw new Error(error.message)

  revalidatePath(`/admin/courses/${id}`)
}

/** A date move can put somebody on two courses at once, and until now it did so
    silently: the clash rule only ever ran inside the staffing panel, and whoever
    moves dates is not on the staffing screen. So the move reports what it just
    created — a warning, never a refusal. Moving a course onto dates that clash is
    sometimes the right call; not being told is never.

    Null when the new dates are clean, so the caller shows nothing. */
export async function updateInstanceDates(
  id: string,
  formData: FormData
): Promise<{ clash: string | null }> {
  await requireAdmin()

  const starts_at = (formData.get('starts_at') as string) || null
  const ends_at   = (formData.get('ends_at') as string) || null

  const admin = createAdminClient()
  const { data: before } = await admin
    .from('course_instances')
    .select('status')
    .eq('id', id)
    .single()

  const { error } = await admin
    .from('course_instances')
    .update({ starts_at, ends_at })
    .eq('id', id)

  if (error) throw new Error(error.message)

  // Breaks live strictly inside the window, so moving the window can strand
  // one: a rest day now outside the course, or overlapping its first or last
  // day. Trimmed to the part that still falls inside, and dropped when none of
  // it does — the alternative is an off-day the course no longer contains,
  // which every reader of the dates then has to explain away.
  if (starts_at && ends_at) {
    const { data: offs } = await admin
      .from('instance_off_days')
      .select('id, off_date, end_date, travel')
      .eq('instance_id', id)
    if (offs && offs.length > 0) {
      await applyOffDays(admin, id, offs, clampOffDays(toSpans(offs), starts_at, ends_at))
    }
  }

  // The crew are not emailed from here. This runs on every drag of the date
  // painter, and a mail per drag is what people learn to ignore. The course
  // page asks instead, for as long as these dates differ from the ones the
  // crew were last told (announceDateChange below).
  //
  // Unless there is nobody to ask about: then the new dates are simply the
  // announced ones. Otherwise a course moved before anyone was staffed would
  // later say "Previously: …" about dates its crew never heard.
  if (before && before.status !== 'cancelled') {
    after(async () => {
      try {
        const { crew, interested } = await dateChangeRecipients(admin, id)
        if (crew.length === 0 && interested.length === 0) {
          await admin
            .from('course_instances')
            .update({ dates_announced_starts_at: starts_at, dates_announced_ends_at: ends_at })
            .eq('id', id)
        }
      } catch (e) {
        console.error('Course date announcement check failed:', e)
      }
    })
  }

  // The start date is part of the slug, so moving a course has to rewrite it.
  await resyncSlug(admin, id)

  after(() => syncCourseCalendar(createAdminClient(), id))
  revalidatePath(`/admin/courses/${id}`)
  revalidatePath(`/portal/${id}`)

  // Read after the write and after the off-days were clamped, because both move
  // which days this course actually holds — and a clash is about days held, not
  // days typed.
  return { clash: await crewClashNotice(admin, id) }
}

type AnnouncedRow = {
  starts_at: string | null
  ends_at: string | null
  dates_announced_starts_at: string | null
  dates_announced_ends_at: string | null
}

/** Settle the course's dates as the ones the crew know about, but only if
    nobody else got there first: two clicks of the button, or two admins,
    would otherwise both send. True when this call is the one that did it. */
async function claimAnnouncement(
  admin: ReturnType<typeof createAdminClient>,
  id: string,
  row: AnnouncedRow
): Promise<boolean> {
  let q = admin
    .from('course_instances')
    .update({ dates_announced_starts_at: row.starts_at, dates_announced_ends_at: row.ends_at })
    .eq('id', id)
  q = row.dates_announced_starts_at === null ? q.is('dates_announced_starts_at', null) : q.eq('dates_announced_starts_at', row.dates_announced_starts_at)
  q = row.dates_announced_ends_at === null ? q.is('dates_announced_ends_at', null) : q.eq('dates_announced_ends_at', row.dates_announced_ends_at)
  const { data, error } = await q.select('id')
  if (error) throw new Error(error.message)
  return (data ?? []).length > 0
}

/** Tell the crew the course's dates have moved, once they have stopped
    moving. Says the dates it was last announced at as "Previously", not the
    dates of the last drag — those were never news to anybody. */
export async function announceDateChange(id: string): Promise<ActionResult> {
  await requireAdmin()
  const admin = createAdminClient()
  const { data: row } = await admin
    .from('course_instances')
    .select('starts_at, ends_at, dates_announced_starts_at, dates_announced_ends_at, course_type, custom_title, client_name, location')
    .eq('id', id)
    .single()
  if (!row) throw new Error('Course not found')

  const { starts_at, ends_at } = row
  const was = { starts_at: row.dates_announced_starts_at, ends_at: row.dates_announced_ends_at }
  if (was.starts_at === starts_at && was.ends_at === ends_at) return
  if (!(await claimAnnouncement(admin, id, row))) return

  try {
    const { crew, interested } = await dateChangeRecipients(admin, id)
    if ((crew.length > 0 || interested.length > 0) && process.env.RESEND_API_KEY) {
      const { courseShortName } = await import('@/lib/courses')
      const courseName = courseShortName(row.course_type, row.custom_title)
      const wasScheduled = Boolean(was.starts_at)
      const when = dateRange(starts_at, ends_at)
      const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://peak-rescue.com'
      const subject = `${starts_at ? (wasScheduled ? 'New dates' : 'Dates set') : 'Dates removed'} — ${courseName} (${when})`
      const head = [
        starts_at
          ? `${courseName} is now scheduled for ${when}.`
          : `${courseName} no longer has dates on the calendar.`,
        wasScheduled ? `Previously: ${dateRange(was.starts_at, was.ends_at)}` : null,
        '',
        `Course: ${courseName}${row.client_name ? ` · ${row.client_name}` : ''}`,
        row.location ? `Location: ${row.location}` : null,
      ]
      const from = 'Peak Rescue Portal <noreply@peak-rescue.com>'
      const lines = (l: (string | null)[]) => l.filter((x): x is string => x !== null).join('\n')

      const { sendMailBatch } = await import('@/lib/mailer')
      const { error } = await sendMailBatch([
        ...(crew.length > 0
          ? [{ from, to: crew, subject, text: lines([...head, '', `Details: ${siteUrl}/portal/${id}`]) }]
          : []),
        // Their yes was to the old dates, so ask again rather than assume
        // it carries over. The link is the page they answered on.
        ...interested.map((p) => ({
          from,
          to: [p.email],
          subject,
          text: lines([
            `${p.name.split(' ')[0]}, you said you were interested in this course, and its dates have changed.`,
            '',
            ...head,
            '',
            starts_at ? 'Still available for the new dates? Update your answer here:' : 'Your answer stands for now — we will be in touch when it has dates again:',
            `${siteUrl}/staffing/${p.token}`,
          ]),
        })),
      ])
      if (error) throw new Error(error.message)
    }
  } catch (e) {
    // Nobody was told, so the question goes back on the page rather than
    // the course pretending it was answered.
    await admin
      .from('course_instances')
      .update({ dates_announced_starts_at: was.starts_at, dates_announced_ends_at: was.ends_at })
      .eq('id', id)
    console.error('Course date-change email failed:', e)
    return refuse('The email did not go out. Try again in a moment.')
  }

  revalidatePath(`/portal/${id}`)
}

/** The dates moved and nobody needs to hear it — a slip caught before anyone
    could have acted on it, or a crew already told in person. */
export async function skipDateChange(id: string) {
  await requireAdmin()
  const admin = createAdminClient()
  const { data: row } = await admin
    .from('course_instances')
    .select('starts_at, ends_at, dates_announced_starts_at, dates_announced_ends_at')
    .eq('id', id)
    .single()
  if (!row) throw new Error('Course not found')
  await claimAnnouncement(admin, id, row)
  revalidatePath(`/portal/${id}`)
}

/** Who on this course is now double-booked, in one sentence, or null.
    Deliberately never throws: this is a warning attached to a save that has
    already succeeded, and losing the save because the warning could not be
    worked out would be the worse failure by far. */
async function crewClashNotice(
  admin: ReturnType<typeof createAdminClient>,
  instanceId: string
): Promise<string | null> {
  try {
    const { loadCrewClashes } = await import('@/lib/crew-clashes')
    return (await loadCrewClashes(admin, instanceId)).sentence
  } catch (e) {
    console.error('Crew clash check failed:', e)
    return null
  }
}

export async function addOffDay(instanceId: string, formData: FormData) {
  await requireAdmin()
  const admin = createAdminClient()
  const off_date = formData.get('off_date') as string
  const end_date = (formData.get('end_date') as string) || null
  if (!off_date) throw new Error('Date is required')
  if (end_date && end_date < off_date) throw new Error('Off-day end date must be on or after its start date')

  // Guard against the classic mistake: entering the course dates here.
  // Off-days must fall strictly inside the course window.
  const { data: inst } = await admin
    .from('course_instances')
    .select('starts_at, ends_at')
    .eq('id', instanceId)
    .single()
  if (!inst?.starts_at || !inst?.ends_at) {
    throw new Error('Set the course start and end dates first — off-days are breaks inside that window')
  }
  const last = end_date ?? off_date
  if (off_date <= inst.starts_at || last >= inst.ends_at) {
    throw new Error(
      `Off-days must fall inside the course (${inst.starts_at} – ${inst.ends_at}), not on its first/last day. ` +
        'If you meant to set the course dates, use Course start/end above.'
    )
  }

  const { error } = await admin
    .from('instance_off_days')
    .insert({ instance_id: instanceId, off_date, end_date: end_date ?? null })

  if (error) throw new Error(error.message)
  revalidatePath(`/admin/courses/${instanceId}`)
  revalidatePath(`/portal/${instanceId}`)
}

// Whether the crew travels on one particular break.
//
// Not a second copy of setBreaksPaid, which answers whether a break the crew
// sits through is paid at all, once, for the course. This is where the travel
// days are, and that genuinely differs break to break: the instructor drives
// home on some weekends of a seven-week course and stays put on others. Which
// week each of those falls in is what decides whether its hours are straight
// or premium, so it cannot be a count — see migration 303.
export async function setOffDayTravel(instanceId: string, offDayId: string, travel: boolean) {
  await requireAdmin()

  const { error } = await createAdminClient()
    .from('instance_off_days')
    .update({ travel })
    .eq('id', offDayId)
    .eq('instance_id', instanceId)

  if (error) throw new Error(error.message)
  revalidatePath(`/admin/courses/${instanceId}`)
  revalidatePath(`/portal/${instanceId}`)
}

// Every weekend of the course, off, in one press.
//
// Six or seven strokes of the same gesture is where painting breaks stops
// happening: the first fortnight gets drawn and the rest of a seven-week
// course quietly claims to run through August. Added to the breaks already
// there rather than replacing them, so a break somebody drew midweek survives.
export async function paintWeekendsOff(
  instanceId: string,
  travel: boolean
): Promise<{ clash: string | null }> {
  await requireAdmin()
  const admin = createAdminClient()

  const { data: inst } = await admin
    .from('course_instances')
    .select('starts_at, ends_at')
    .eq('id', instanceId)
    .single()
  if (!inst?.starts_at || !inst?.ends_at) {
    throw new Error('Set the course start and end dates first — breaks are days inside that window')
  }

  const { data: rows } = await admin
    .from('instance_off_days')
    .select('id, off_date, end_date, travel')
    .eq('instance_id', instanceId)

  // Laid down one weekend at a time through the same stroke rule the painter
  // uses, so a weekend that abuts a break already there merges with it instead
  // of becoming a second row claiming the same days.
  let next = toSpans(rows ?? [])
  for (const w of weekendSpans(inst.starts_at, inst.ends_at, travel)) {
    next = strokeOffDays(next, w.from, w.to, true)
    if (travel) {
      // strokeOffDays keeps travel when it swallows a travel span; a weekend
      // landing on virgin days has nothing to inherit it from.
      next = next.map((s) => (s.from <= w.from && s.to >= w.to ? { ...s, travel: true as const } : s))
    }
  }
  await applyOffDays(admin, instanceId, rows ?? [], next)

  revalidatePath(`/admin/courses/${instanceId}`)
  revalidatePath(`/portal/${instanceId}`)
  return { clash: await crewClashNotice(admin, instanceId) }
}

// A custom booking is work we are hired to do, or a course we teach.
//
// 296 set this once, when the booking was made, on the reasoning that a typed
// course reads its answer off its offering and only a custom one has to say.
// True — but a custom booking made as a course and later understood to be a
// job had no way back, and the only way to correct one was SQL. The fact is
// still one fact; it just turns out to be one somebody learns late.
//
// Only a custom booking. A typed course is whatever its offering is, and
// writing this on one would change nothing while looking like it had.
//
// Becoming a job hides the students, curriculum and gear doors, so it refuses
// while any of those hold something: hiding an enrolled student is how
// somebody stops being on a course without anybody deciding they should.
export async function setCourseJob(instanceId: string, job: boolean) {
  await requireAdmin()
  const admin = createAdminClient()

  const { data: inst } = await admin
    .from('course_instances')
    .select('course_type')
    .eq('id', instanceId)
    .single()
  if (!inst) throw new Error('Course not found')
  if (inst.course_type !== 'custom') {
    throw new Error('Only a custom booking can be switched between a course and a job — this one is a typed offering')
  }

  if (job) {
    const { count } = await admin
      .from('enrollments')
      .select('id', { count: 'exact', head: true })
      .eq('instance_id', instanceId)
    if (count && count > 0) {
      throw new Error(
        `${count} ${count === 1 ? 'person is' : 'people are'} enrolled — a job has no students, so unenrol them first or leave this a course`
      )
    }
  }

  const { error } = await admin.from('course_instances').update({ job }).eq('id', instanceId)
  if (error) throw new Error(error.message)
  revalidatePath(`/admin/courses/${instanceId}`)
  revalidatePath(`/portal/${instanceId}`)
}

// One answer for the whole course: the crew stays over the weekend on the
// clock, or they go home and are off it. Asked per break for a while, which
// only ever produced the same answer written several times.
export async function setBreaksPaid(instanceId: string, breaks_paid: boolean) {
  await requireAdmin()

  const { error } = await createAdminClient()
    .from('course_instances')
    .update({ breaks_paid })
    .eq('id', instanceId)

  if (error) throw new Error(error.message)
  revalidatePath(`/admin/courses/${instanceId}`)
  revalidatePath(`/portal/${instanceId}`)
}

export async function removeOffDay(instanceId: string, offDayId: string) {
  await requireAdmin()

  const { error } = await createAdminClient()
    .from('instance_off_days')
    .delete()
    .eq('id', offDayId)

  if (error) throw new Error(error.message)
  revalidatePath(`/admin/courses/${instanceId}`)
  revalidatePath(`/portal/${instanceId}`)
}

// Breaks as they are drawn on the calendar: a stroke over a run of days either
// marks them off or rubs them out, rather than a form describing one range.
// The gesture is the whole vocabulary, so the arithmetic that a form left to
// the person filling it in — this range meets that one, this click lands in
// the middle of a five-day break — happens here.
//
// `paint` false erases, and can split a break into the two ends that survive.
// A painted stroke swallows every break it touches or abuts into one row, and
// that row is paid if the stroke or anything it swallowed was: two breaks that
// disagree already read as paid everywhere else (see computeBlocks), and a
// stroke must not quietly take pay away from days that had it.
//
// Reports double-bookings too, like a date move does: a break is days the course
// stops holding, so painting one can clear a clash and erasing one can create
// it. Somebody freed by a rest week is genuinely free that week — that is the
// whole reason the overlap is counted day by day.
export async function paintOffDays(
  instanceId: string,
  a: string,
  b: string,
  paint: boolean
): Promise<{ clash: string | null }> {
  await requireAdmin()
  const admin = createAdminClient()

  let from = a < b ? a : b
  let to = a < b ? b : a

  const { data: inst } = await admin
    .from('course_instances')
    .select('starts_at, ends_at')
    .eq('id', instanceId)
    .single()
  if (!inst?.starts_at || !inst?.ends_at) {
    throw new Error('Set the course start and end dates first — breaks are days inside that window')
  }

  // A break can only be drawn between the first day and the last: those two
  // are what the course *is*, so a stroke that overshoots them is clipped
  // rather than allowed to move them behind your back. Erasing is left
  // unclipped — a stroke that overshoots still clears everything it covered.
  if (paint) {
    const first = dayShift(inst.starts_at, 1)
    const last = dayShift(inst.ends_at, -1)
    if (from < first) from = first
    if (to > last) to = last
    if (to < from) return { clash: null }
  }

  const { data: rows } = await admin
    .from('instance_off_days')
    .select('id, off_date, end_date, travel')
    .eq('instance_id', instanceId)

  const next = strokeOffDays(toSpans(rows ?? []), from, to, paint)
  await applyOffDays(admin, instanceId, rows ?? [], next)

  revalidatePath(`/admin/courses/${instanceId}`)
  revalidatePath(`/portal/${instanceId}`)

  return { clash: await crewClashNotice(admin, instanceId) }
}

export async function addModule(instanceId: string, formData: FormData) {
  await requireCourseStaff(instanceId)
  const admin = createAdminClient()

  const title    = formData.get('title') as string
  const audience = (formData.get('audience') as string) || 'both'

  const { data: existing } = await admin
    .from('course_modules')
    .select('order')
    .eq('instance_id', instanceId)
    .order('order', { ascending: false })
    .limit(1)
    .single()

  const order = existing ? (existing.order as number) + 1 : 0

  const { error } = await admin
    .from('course_modules')
    .insert({ instance_id: instanceId, title, audience, order })

  if (error) throw new Error(error.message)
  revalidatePath(`/admin/courses/${instanceId}`)
}

export async function deleteModule(instanceId: string, moduleId: string) {
  await requireModuleStaff(moduleId)

  const { error } = await createAdminClient()
    .from('course_modules')
    .delete()
    .eq('id', moduleId)

  if (error) throw new Error(error.message)
  revalidatePath(`/admin/courses/${instanceId}`)
}

// A section's audience was fixed at creation, so a curriculum block put in as
// instructors-only could never be opened up without deleting and rebuilding
// it. The pill on the section header is the control now, so it needs this.
export async function setModuleAudience(
  instanceId: string,
  moduleId: string,
  audience: 'internal' | 'shared'
) {
  await requireModuleStaff(moduleId)

  // course_modules keeps the older three-value enum, where 'both' is the
  // shared case and 'instructor' the internal one. moduleAudience() folds
  // them the same way on the way out.
  const { error } = await createAdminClient()
    .from('course_modules')
    .update({ audience: audience === 'internal' ? 'instructor' : 'both' })
    .eq('id', moduleId)

  if (error) throw new Error(error.message)
  revalidatePath(`/admin/courses/${instanceId}`)
  revalidatePath(`/portal/${instanceId}`)
}

export async function addItem(instanceId: string, moduleId: string, formData: FormData) {
  const { admin } = await requireModuleStaff(moduleId)

  const title       = formData.get('title') as string
  const type        = formData.get('type') as string
  const url         = formData.get('url') as string
  const description = (formData.get('description') as string) || null

  const { data: existing } = await admin
    .from('course_items')
    .select('order')
    .eq('module_id', moduleId)
    .order('order', { ascending: false })
    .limit(1)
    .single()

  const order = existing ? (existing.order as number) + 1 : 0

  const { error } = await admin
    .from('course_items')
    .insert({ module_id: moduleId, title, type, url, description, order })

  if (error) throw new Error(error.message)
  revalidatePath(`/admin/courses/${instanceId}`)
}

// Attach published library items to a section. Stores references, not
// copies — editing the library entry updates every course pointing at it.
//
// Course staff, like the rest of the curriculum writes: pulling published
// material onto your own course is not editing the library.
export async function addLibraryItems(instanceId: string, moduleId: string, itemIds: string[]) {
  const { admin } = await requireModuleStaff(moduleId)
  if (itemIds.length === 0) return

  const { data: existing } = await admin
    .from('course_items')
    .select('order, library_item_id')
    .eq('module_id', moduleId)
  const have = new Set((existing ?? []).map((c) => c.library_item_id).filter(Boolean))
  let order = Math.max(-1, ...(existing ?? []).map((c) => c.order as number)) + 1

  // Title is denormalised only so legacy free-typed rows and references can
  // share a NOT NULL column; the reference's real title comes from the library.
  const { data: lib } = await admin
    .from('library_items')
    .select('id, title')
    .in('id', itemIds)
    .eq('status', 'published')
    // Belt to the picker's braces: the only ids reaching here came from a
    // list this flag was already filtered out of, and a hand-posted id should
    // not be the way around that.
    .eq('admin_only', false)

  const rows = (lib ?? []).filter((l) => !have.has(l.id)).map((l) => ({
    module_id: moduleId,
    library_item_id: l.id,
    title: l.title,
    order: order++,
  }))
  if (rows.length === 0) return

  const { error } = await admin.from('course_items').insert(rows)
  if (error) throw new Error(error.message)

  revalidatePath(`/admin/courses/${instanceId}`)
  revalidatePath(`/portal/${instanceId}`)
}

// Library material for a course's pickers, fetched on demand. Loading ~700
// items on every course-page render cost about half a second whether or not
// anyone opened a picker — and every delete revalidates the page.
export async function loadPickerItems(instanceId: string) {
  await requireCourseStaff(instanceId)
  const admin = createAdminClient()

  const [{ data: inst }, { data: rows }] = await Promise.all([
    admin.from('course_instances').select('course_type, custom_categories, location, venue_id, region').eq('id', instanceId).single(),
    admin
      .from('library_items')
      .select('id, title, url, kind, audience, disciplines, topics, venue_id, region, bucket, source_class, venues(name)')
      .eq('status', 'published')
      // Permits, MOUs, COIs. Company paperwork is not course material, so it
      // is not offered to a course — which also means nothing downstream of
      // here has to know the flag exists.
      .eq('admin_only', false)
      .order('title')
      .limit(1000),
  ])
  if (!inst) return []

  const { courseCapabilityCategories } = await import('@/lib/capabilities')
  const matching = courseCapabilityCategories(inst.course_type, inst.custom_categories)

  // Place match, best signal first: the venue the course is actually set to,
  // then the region code. The old substring compare of location against venue
  // name is the last resort, kept only for courses with no venue set yet.
  const loc = (inst.location ?? '').toLowerCase().trim()

  return ((rows ?? []) as unknown as {
    id: string; title: string; url: string | null; kind: string; audience: 'internal' | 'shared'
    disciplines: string[]; topics: string[]; venue_id: string | null; region: string | null; bucket: string
    source_class: string | null; venues: { name: string } | null
  }[]).map((l) => {
    const venueName = l.venues?.name ?? null
    const venueMatches = inst.venue_id
      ? l.venue_id === inst.venue_id
      : Boolean(venueName && loc && (loc.includes(venueName.toLowerCase()) || venueName.toLowerCase().includes(loc)))
    const regionMatches = Boolean(inst.region && l.region && l.region === inst.region)
    return {
      id: l.id, title: l.title, url: l.url, kind: l.kind, audience: l.audience,
      disciplines: l.disciplines, topics: l.topics, venue_id: l.venue_id, bucket: l.bucket,
      venueName, sourceClass: l.source_class,
      suggested: venueMatches || regionMatches || l.disciplines.some((d) => matching.includes(d as never)),
    }
  })
}

// What a template would add to this course — for the preview, so applying
// isn't a leap of faith. Sections already present are marked, and items
// already on the course are excluded from the counts.
export async function previewCourseTemplate(instanceId: string, templateId: string) {
  await requireCourseStaff(instanceId)
  const admin = createAdminClient()

  const [{ data: sections }, { data: existingModules }, { data: onCourse }] = await Promise.all([
    admin
      .from('course_template_sections')
      .select('id, title, audience, sort_order, course_template_items(item_id, sort_order, library_items(id, title, kind, audience))')
      .eq('template_id', templateId)
      .order('sort_order'),
    admin.from('course_modules').select('title').eq('instance_id', instanceId),
    admin.from('course_items').select('library_item_id, course_modules!inner(instance_id)').eq('course_modules.instance_id', instanceId),
  ])

  const haveSections = new Set((existingModules ?? []).map((m) => (m.title as string).toLowerCase()))
  const haveItems = new Set((onCourse ?? []).map((c) => c.library_item_id).filter(Boolean))

  return ((sections ?? []) as unknown as {
    title: string
    audience: 'internal' | 'shared'
    course_template_items: { library_items: { id: string; title: string; kind: string; audience: string } | null }[]
  }[]).map((s) => ({
    title: s.title,
    audience: s.audience,
    sectionExists: haveSections.has(s.title.toLowerCase()),
    items: s.course_template_items
      .map((i) => i.library_items)
      .filter((i): i is { id: string; title: string; kind: string; audience: string } => Boolean(i))
      .map((i) => ({ ...i, alreadyOnCourse: haveItems.has(i.id) })),
  }))
}

// Applying a template rebuilds a known course shape: its sections in order,
// each holding references to the same library items. Idempotent — sections
// that already exist are reused and items already present are skipped, so it
// can be re-run after the template gains material. Items deselected in the
// preview arrive as excludeItemIds; a new section whose every item was
// deselected is not created at all.
export async function applyCourseTemplate(instanceId: string, templateId: string, excludeItemIds: string[] = []) {
  await requireCourseStaff(instanceId)
  const admin = createAdminClient()
  const excluded = new Set(excludeItemIds)

  const { data: sections } = await admin
    .from('course_template_sections')
    .select('id, title, audience, sort_order, course_template_items(item_id, sort_order)')
    .eq('template_id', templateId)
    .order('sort_order')
  if (!sections?.length) return { sections: 0, items: 0 }

  const { data: existingModules } = await admin
    .from('course_modules')
    .select('id, title, "order"')
    .eq('instance_id', instanceId)
  const byTitle = new Map((existingModules ?? []).map((m) => [m.title.toLowerCase(), m.id]))
  let nextOrder = Math.max(-1, ...(existingModules ?? []).map((m) => m.order as number)) + 1

  let madeSections = 0
  let addedItems = 0

  for (const sec of sections) {
    const allWanted = ((sec.course_template_items ?? []) as { item_id: string; sort_order: number }[])
      .sort((a, b) => a.sort_order - b.sort_order)
    const wanted = allWanted.filter((w) => !excluded.has(w.item_id))

    let moduleId = byTitle.get(sec.title.toLowerCase())
    if (!moduleId && allWanted.length > 0 && wanted.length === 0) continue
    if (!moduleId) {
      const { data, error } = await admin
        .from('course_modules')
        .insert({
          instance_id: instanceId,
          title: sec.title,
          audience: sec.audience === 'internal' ? 'instructor' : 'both',
          order: nextOrder++,
        })
        .select('id')
        .single()
      if (error) throw new Error(error.message)
      moduleId = data.id
      madeSections++
    }

    if (wanted.length === 0) continue

    // Only published items, and only ones not already in this section.
    const [{ data: live }, { data: current }] = await Promise.all([
      admin.from('library_items').select('id, title').in('id', wanted.map((w) => w.item_id)).eq('status', 'published'),
      admin.from('course_items').select('order, library_item_id').eq('module_id', moduleId),
    ])
    const have = new Set((current ?? []).map((c) => c.library_item_id).filter(Boolean))
    let order = Math.max(-1, ...(current ?? []).map((c) => c.order as number)) + 1
    const titleById = new Map((live ?? []).map((l) => [l.id, l.title]))

    const rows = wanted
      .filter((w) => titleById.has(w.item_id) && !have.has(w.item_id))
      .map((w) => ({
        module_id: moduleId!,
        library_item_id: w.item_id,
        title: titleById.get(w.item_id)!,
        order: order++,
      }))
    if (rows.length === 0) continue

    const { error } = await admin.from('course_items').insert(rows)
    if (error) throw new Error(error.message)
    addedItems += rows.length
  }

  revalidatePath(`/admin/courses/${instanceId}`)
  revalidatePath(`/portal/${instanceId}`)
  return { sections: madeSections, items: addedItems }
}

// Bulk-apply library material to a course: each group becomes a section (or
// merges into one that already exists), holding the items ticked under it.
// Sections carry their own audience, so a whole group can be held back to
// instructors — venue and instructor-info groups usually are.
export async function applyLibrarySelection(
  instanceId: string,
  groups: {
    title: string
    audience: 'internal' | 'shared'
    // Per-item audience: set only where it differs from the section, which is
    // how a single item stays instructor-only inside a shared section.
    items: { id: string; audience?: 'internal' | 'shared' }[]
  }[]
) {
  await requireCourseStaff(instanceId)
  const admin = createAdminClient()

  const wanted = groups.filter((g) => g.items.length > 0)
  if (wanted.length === 0) return { sections: 0, items: 0 }

  const { data: existingModules } = await admin
    .from('course_modules')
    .select('id, title, "order"')
    .eq('instance_id', instanceId)
  const byTitle = new Map((existingModules ?? []).map((m) => [m.title.toLowerCase(), m]))
  let nextOrder = Math.max(-1, ...(existingModules ?? []).map((m) => m.order as number)) + 1

  // Four writes for the whole selection, however many sections it spans. This
  // used to walk the sections one at a time, and each one cost three round
  // trips of its own — look up the library rows, look up what the section
  // already holds, insert the rest — so applying a five-section suggestion
  // was fifteen trips in series behind a single click.
  //
  // Nothing in a section depended on the section before it, which is what
  // made the walk pointless: the library lookup is one question about every
  // id at once, the sections that need making can be made together, and the
  // rows can all go in at the end. Module ids are minted here so the items
  // know where they belong before the modules have been written.
  const { data: lib } = await admin
    .from('library_items')
    .select('id, title')
    .in('id', [...new Set(wanted.flatMap((g) => g.items.map((i) => i.id)))])
    .eq('status', 'published')
    .eq('admin_only', false)
  const libById = new Map((lib ?? []).map((l) => [l.id as string, l.title as string]))

  const newModules: { id: string; instance_id: string; title: string; audience: string; order: number }[] = []
  const moduleFor = new Map<(typeof wanted)[number], string>()
  for (const g of wanted) {
    const existing = byTitle.get(g.title.toLowerCase())?.id
    if (existing) { moduleFor.set(g, existing); continue }
    const id = crypto.randomUUID()
    newModules.push({
      id,
      instance_id: instanceId,
      title: g.title.slice(0, 120),
      audience: g.audience === 'internal' ? 'instructor' : 'both',
      order: nextOrder++,
    })
    moduleFor.set(g, id)
  }
  if (newModules.length) {
    const { error } = await admin.from('course_modules').insert(newModules)
    if (error) throw new Error(error.message)
  }

  // Only the sections that already existed can be holding anything, and the
  // duplicate guard is a partial unique index — which PostgREST can't use for
  // ON CONFLICT inference — so the rows already there are skipped explicitly.
  const existingIds = [...moduleFor.values()].filter((id) => !newModules.some((m) => m.id === id))
  const { data: current } = existingIds.length
    ? await admin.from('course_items').select('module_id, "order", library_item_id').in('module_id', existingIds)
    : { data: [] }
  const heldBy = new Map<string, Set<string>>()
  const nextItemOrder = new Map<string, number>()
  for (const c of current ?? []) {
    const mod = c.module_id as string
    if (c.library_item_id) heldBy.set(mod, (heldBy.get(mod) ?? new Set()).add(c.library_item_id as string))
    nextItemOrder.set(mod, Math.max(nextItemOrder.get(mod) ?? 0, (c.order as number) + 1))
  }

  const rows: {
    module_id: string; library_item_id: string; title: string
    audience: 'internal' | 'shared' | null; order: number
  }[] = []
  for (const g of wanted) {
    const moduleId = moduleFor.get(g)!
    // A copy, because two groups can name the same section, and the second
    // must not re-add what the first has already queued.
    const have = new Set(heldBy.get(moduleId) ?? [])
    let order = nextItemOrder.get(moduleId) ?? 0
    for (const i of g.items) {
      const title = libById.get(i.id)
      if (!title || have.has(i.id)) continue
      have.add(i.id)
      rows.push({
        module_id: moduleId,
        library_item_id: i.id,
        title,
        // Only store an override when it differs from the section's level.
        audience: i.audience && i.audience !== g.audience ? i.audience : null,
        order: order++,
      })
    }
  }

  if (rows.length) {
    const { error } = await admin.from('course_items').insert(rows)
    if (error) throw new Error(error.message)
  }

  const sections = newModules.length
  const items = rows.length

  revalidatePath(`/admin/courses/${instanceId}`)
  revalidatePath(`/portal/${instanceId}`)
  return { sections, items }
}

// Bulk-remove items from a course's sections. Removes the link, never the
// library entry.
export async function removeCourseItems(instanceId: string, itemIds: string[]) {
  await requireAdmin()
  if (itemIds.length === 0) return
  const { error } = await createAdminClient().from('course_items').delete().in('id', itemIds)
  if (error) throw new Error(error.message)
  revalidatePath(`/admin/courses/${instanceId}`)
  revalidatePath(`/portal/${instanceId}`)
}

// Per-course visibility override; null restores the library item's own level.
export async function setItemAudience(instanceId: string, itemId: string, audience: 'internal' | 'shared' | null) {
  await requireItemStaff(itemId)
  const { error } = await createAdminClient()
    .from('course_items')
    .update({ audience })
    .eq('id', itemId)
  if (error) throw new Error(error.message)
  revalidatePath(`/admin/courses/${instanceId}`)
  revalidatePath(`/portal/${instanceId}`)
}

export async function deleteItem(instanceId: string, itemId: string) {
  await requireItemStaff(itemId)

  const { error } = await createAdminClient()
    .from('course_items')
    .delete()
    .eq('id', itemId)

  if (error) throw new Error(error.message)
  revalidatePath(`/admin/courses/${instanceId}`)
}

// ─── Filing a curriculum item into the library ──────────────────────────────
//
// An item typed onto one course is often exactly what the library was
// missing. Filing it is an admin call, unlike the rest of the curriculum
// writes — course staff build their own course, the shelves are not theirs —
// and it is asked rather than guessed: the classifier's verdict is the
// starting point of the form, not the answer.
//
// Both actions read the course from the item, never from the caller.

type CurriculumRow = {
  id: string; title: string; type: string | null; url: string | null
  audience: string | null; library_item_id: string | null
  instanceId: string; sectionAudience: string
}

async function curriculumRow(
  admin: ReturnType<typeof createAdminClient>,
  itemId: string
): Promise<CurriculumRow | { error: string }> {
  const { data: item } = await admin
    .from('course_items')
    .select('id, title, type, url, audience, library_item_id, course_modules(instance_id, audience)')
    .eq('id', itemId)
    .single()
  const mod = item?.course_modules as unknown as { instance_id: string; audience: string } | null
  if (!item || !mod) return refuse('That item is no longer on this course')
  if (item.library_item_id) return refuse('That item is already in the library')
  if (!item.url) return refuse('That item has no link to save')
  return { ...item, instanceId: mod.instance_id, sectionAudience: mod.audience } as CurriculumRow
}

// Same match addLinkToLibrary refuses on. Here it is a reason to link rather
// than to stop: the item is already the library's, it just doesn't know it.
async function libraryItemAt(admin: ReturnType<typeof createAdminClient>, url: string) {
  const { data } = await admin
    .from('library_items')
    .select('id, title, audience, admin_only')
    .eq('url', url)
    .neq('status', 'archived')
    .limit(1)
    .maybeSingle()
  return data as { id: string; title: string; audience: string; admin_only: boolean } | null
}

export type CurriculumFilingDraft =
  | { error: string }
  | { existing: { id: string; title: string; adminOnly: boolean } }
  | {
      draft: {
        title: string
        kind: string
        audience: 'internal' | 'shared'
        place: string
        disciplines: string[]
        topics: string
        /** The classifier could not tell from the title and link. Said beside
            the type, since that is the field it was guessing. */
        unsure: boolean
      }
      venues: Venue[]
      sites: SiteOption[]
    }

/** What the filing form opens with. Read when it opens rather than on every
    course render, because the venue and site lists are only wanted by the
    one admin who clicked. */
export async function curriculumFilingDraft(itemId: string): Promise<CurriculumFilingDraft> {
  await requireAdmin()
  const admin = createAdminClient()

  const row = await curriculumRow(admin, itemId)
  if ('error' in row) return row

  // Already on a shelf: there is nothing to ask. A form here would either be
  // ignored or make the second copy the dedupe exists to prevent, so the
  // person is told what it is filed as and offered the link.
  const existing = await libraryItemAt(admin, row.url!)
  if (existing) return { existing: { id: existing.id, title: existing.title, adminOnly: existing.admin_only } }

  const [{ data: inst }, { data: venueRows }, { data: siteRows }] = await Promise.all([
    admin.from('course_instances').select('region, venue_id, course_type, custom_categories').eq('id', row.instanceId).single(),
    admin.from('venues').select('id, name, region, region_code, client_name, notes, links, contacts, active').order('name'),
    admin.from('sites').select('id, name, kind, beta, venue_id, venues(name)').eq('active', true).order('name'),
  ])

  // It came through the curriculum, so teaching material is the fallback; the
  // classifier still wins when it is sure, so a permit pasted into a section
  // starts out as a permit.
  const fallbackKind = row.type === 'video' ? 'video' : 'reference'
  const verdict = classify({ title: row.title, url: row.url, kind: fallbackKind, bucket: 'teaching', source_topic: null })

  // An instructors-only section makes the item instructors-only whatever its
  // own pill says, and the library copy should not quietly open it up.
  const audience: 'internal' | 'shared' =
    moduleAudience(row.sectionAudience) === 'internal' || row.audience === 'internal' ? 'internal' : 'shared'

  return {
    draft: {
      title: row.title,
      kind: verdict.confident ? verdict.kind ?? fallbackKind : fallbackKind,
      audience,
      // PlaceSelect's value format. Not its placeValue helper: that lives in a
      // client module, and imported here it would arrive as a client
      // reference rather than a function.
      place: inst?.venue_id ? `venue:${inst.venue_id}` : inst?.region ? `region:${inst.region}` : '',
      disciplines: inst ? (courseCapabilityCategories(inst.course_type, inst.custom_categories) as string[]) : [],
      // NEEDS_SORTING is not prefilled even when unsure: the admin filling
      // this in is the sorting, and a tag the software put in their box is one
      // they would have to remember to delete (clearSortingMark's reasoning).
      topics: '',
      unsure: !verdict.confident,
    },
    venues: (venueRows ?? []) as Venue[],
    sites: ((siteRows ?? []) as unknown as {
      id: string; name: string; kind: string | null; beta: string | null; venue_id: string | null; venues: { name: string } | null
    }[]).map((s) => ({ id: s.id, name: s.name, kind: s.kind, beta: s.beta, venue_id: s.venue_id, venue_name: s.venues?.name ?? null })),
  }
}

export type CurriculumFilingChoices = {
  title: string
  kind: string
  /** 'admin' is the library's third rung: the admin_only flag. */
  audience: 'internal' | 'shared' | 'admin'
  /** A PlaceSelect value: `region:`, `venue:` or `site:`. */
  place: string
  disciplines: string[]
  topics: string
}

/** The library's resolvePlace, which is not exported from there. A site
    answers for its venue and the venue for its state, so the stored levels
    cannot contradict each other. */
async function resolveFilingPlace(
  admin: ReturnType<typeof createAdminClient>,
  raw: string
): Promise<{ venue_id: string | null; site_id: string | null; region: string | null }> {
  const none = { venue_id: null, site_id: null, region: null }
  const i = raw.indexOf(':')
  const level = i === -1 ? '' : raw.slice(0, i)
  const id = i === -1 ? '' : raw.slice(i + 1)
  if (!id) return none
  if (level === 'region') return { ...none, region: isValidRegion(id) ? id : null }
  if (level === 'venue') {
    const { data } = await admin.from('venues').select('region_code').eq('id', id).maybeSingle()
    return data ? { venue_id: id, site_id: null, region: data.region_code ?? null } : none
  }
  if (level !== 'site') return none
  const { data } = await admin.from('sites').select('venue_id, venues(region_code)').eq('id', id).maybeSingle()
  if (!data) return none
  const venue = data.venues as unknown as { region_code: string | null } | null
  return { venue_id: data.venue_id ?? null, site_id: id, region: venue?.region_code ?? null }
}

/** File the item with the admin's answers, then point the course row at the
    new library item. With no choices it only links, which is all it can do
    when the URL is already on a shelf. */
export async function saveCurriculumItemToLibrary(
  itemId: string,
  choices?: CurriculumFilingChoices
): Promise<ActionResult> {
  await requireAdmin()
  const admin = createAdminClient()

  const row = await curriculumRow(admin, itemId)
  if ('error' in row) return row
  const url = row.url!

  // Checked again here, not trusted from when the form opened: someone may
  // have filed the same link in the meantime.
  const existing = await libraryItemAt(admin, url)

  let libraryItemId: string
  let libraryInternal: boolean
  if (existing) {
    // Company paperwork is never offered to a course (addLibraryItems filters
    // it out), so a course row must not become the way to point at it.
    if (existing.admin_only) {
      return refuse(`That link is already filed as “${existing.title}”, which is admin-only and cannot sit on a course`, { href: LIBRARY_HREF, label: 'Open the library' })
    }
    libraryItemId = existing.id
    libraryInternal = existing.audience === 'internal'
  } else {
    if (!choices) return refuse('Say where it should be filed first')

    // Refused rather than filed-and-left-unlinked. Filing it would leave the
    // course still showing its own copy of a document the admin has just said
    // never belongs on a course, and the button would keep offering to file
    // it again. Admin-only paperwork is filed from the library, where taking
    // it off this course is the decision it actually is.
    if (choices.audience === 'admin') {
      return refuse('Admin-only material cannot stay on a course. Remove it here and add it from the library instead.', { href: LIBRARY_HREF, label: 'Open the library' })
    }

    const title = choices.title.trim().slice(0, 200)
    if (!title) return refuse('It needs a title')
    if (!(LIBRARY_KINDS as readonly string[]).includes(choices.kind)) return refuse('Pick a type')
    const place = await resolveFilingPlace(admin, choices.place)
    // The library's own rule: a map filed nowhere is offered to no course.
    if (choices.kind === 'map' && !place.venue_id && !place.site_id && !place.region) {
      return refuse('A map needs a place — pick the country, state, venue or canyon it is about')
    }
    const validDisciplines = new Set<string>(CAPABILITY_ORDER)
    // Same tidying as the library's tag box, minus the sorting mark: an admin
    // has just classified this by hand, so it is sorted.
    const topics = [...new Set(
      choices.topics.split(',').map((t) => t.trim()).filter((t) => t && t !== NEEDS_SORTING).map((t) => t.slice(0, 60))
    )].slice(0, 12)

    const drive = /drive\.google\.com|docs\.google\.com/i.test(url)
    libraryInternal = choices.audience === 'internal'

    const { data: created, error: createError } = await admin
      .from('library_items')
      .insert({
        title,
        url,
        source_type: drive ? 'drive' : /youtube\.com|youtu\.be/i.test(url) ? 'youtube' : 'link',
        kind: choices.kind,
        // The type decides the shelf, as on the library's own form; the
        // types with no shelf of their own fall back to teaching, which is
        // where curriculum came from.
        bucket: bucketForKind(choices.kind) ?? 'teaching',
        admin_only: false,
        audience: choices.audience,
        venue_id: place.venue_id,
        site_id: place.site_id,
        region: place.region,
        disciplines: choices.disciplines.filter((d) => validDisciplines.has(d)),
        topics,
        // Published, as every promote path files: it was already good enough
        // to put in front of a course, and an admin has just looked at it.
        status: 'published',
      })
      .select('id')
      .single()
    if (createError) throw new Error(createError.message)
    libraryItemId = created.id as string
  }

  // The library item's audience is a ceiling. A row left 'shared' would
  // override an instructors-only document and put it in front of students.
  const clamped = libraryInternal ? { audience: 'internal' } : {}

  // url goes because the library's is the one rendered now — a stale copy
  // here is how a fixed link stays broken on this course. Title stays: the
  // column is NOT NULL, and it is what addLibraryItems writes too.
  const { error } = await admin
    .from('course_items')
    .update({ library_item_id: libraryItemId, url: null, ...clamped })
    .eq('id', itemId)
  if (error) throw new Error(error.message)

  revalidatePath(`/admin/courses/${row.instanceId}`)
  revalidatePath(`/portal/${row.instanceId}`)
  revalidatePath('/admin/library')
}

// The crew plan off a details form: three boxes, each of them allowed to be
// empty. Empty is not zero — a blank shadow box means nobody has said, and zero
// means somebody thought about it and there is no room — so a course that has
// never been broken down keeps reading as "just a head count" rather than as a
// crew of nobody.
function crewPlanFromForm(formData: FormData): CrewPlan {
  const seat = (name: string) => {
    const raw = String(formData.get(name) ?? '').trim()
    if (raw === '') return null
    const n = Number(raw)
    // A seat count is whole people. Anything else is a typo, and a typo that
    // silently became 2.5 instructors is what 208 spent a migration on.
    if (!Number.isInteger(n) || n < 0 || n > 99) throw new Error('Crew seats are whole numbers')
    return n
  }
  return { lead: seat('lead_slots'), assist: seat('assist_slots'), shadow: seat('shadow_slots') }
}

export async function assignInstructor(instanceId: string, formData: FormData) {
  await requireAdmin()
  const admin = createAdminClient()

  const instructor_id = formData.get('instructor_id') as string
  const role          = asInstanceRole(formData.get('role'))

  if (!instructor_id) return

  // Distinguish a new assignment from a wage change so only the former sends
  // the "you're staffed" letter, and read who is already running the course in
  // the same trip. The seat comes along because this upsert overwrites it: a
  // second assign at a different role is a wage change wearing the clothes of
  // an assignment, and it used to go out in silence.
  const [{ data: existing }, { data: crew }] = await Promise.all([
    admin
      .from('instance_instructors')
      .select('id, role')
      .eq('instance_id', instanceId)
      .eq('instructor_id', instructor_id)
      .maybeSingle(),
    admin
      .from('instance_instructors')
      .select('id')
      .eq('instance_id', instanceId)
      .eq('in_charge', true)
      .limit(1),
  ])

  // The first person on a course is running it until somebody says otherwise.
  // Not because lead wage and being primary are the same thing — they are the
  // two facts this column stopped conflating — but because a course with one
  // instructor and nobody answering for it is a readiness warning about
  // nothing, and staffing the second person is when the question gets real.
  //
  // Only ever set on the way in: upserting it on a wage change would quietly
  // hand the course back to whoever was edited last.
  const firstOnCourse = !existing && (crew ?? []).length === 0

  const { error } = await admin
    .from('instance_instructors')
    .upsert(
      { instance_id: instanceId, instructor_id, role, ...(firstOnCourse ? { in_charge: true } : {}) },
      { onConflict: 'instance_id,instructor_id' }
    )

  if (error) throw new Error(error.message)

  // Already on the course, now in a different seat: that is a change to what
  // their week pays, and it gets said so.
  const wasRole = (existing?.role ?? null) as string | null
  if (wasRole !== null && wasRole !== role && process.env.RESEND_API_KEY) {
    after(() => notifyRoleChange(admin, instanceId, instructor_id, wasRole, role))
  }

  // Best-effort notification on new assignments — deferred with after() so
  // the assign click doesn't wait on the email provider.
  if (!existing && process.env.RESEND_API_KEY) {
    after(async () => {
    try {
      const [{ data: instructor }, { data: inst }] = await Promise.all([
        admin.from('instructors').select('name, email').eq('id', instructor_id).single(),
        admin.from('course_instances').select('course_type, custom_title, client_name, location, starts_at, ends_at').eq('id', instanceId).single(),
      ])
      if (instructor?.email && inst) {
        const { courseShortName } = await import('@/lib/courses')
        const courseName = courseShortName(inst.course_type, inst.custom_title)
        const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://peak-rescue.com'
        const dates = inst.starts_at
          ? `${inst.starts_at}${inst.ends_at && inst.ends_at !== inst.starts_at ? ` – ${inst.ends_at}` : ''}`
          : 'dates TBD'
        await sendMail({
          from: 'Peak Rescue Portal <noreply@peak-rescue.com>',
          to: [instructor.email],
          subject: `You're assigned to ${courseName} (${role})`,
          text: [
            `${instructor.name}, you've been assigned as ${role} instructor.`,
            '',
            `Course: ${courseName}${inst.client_name ? ` · ${inst.client_name}` : ''}`,
            `Dates: ${dates}`,
            inst.location ? `Location: ${inst.location}` : null,
            '',
            `Course details and tasks: ${siteUrl}/portal/${instanceId}`,
          ].filter((l): l is string => l !== null).join('\n'),
        })
      }
    } catch (e) {
      console.error('Instructor assignment email failed:', e)
    }
    })
  }

  // New assignments also check medical certs: if theirs will be expired by the
  // course's last day, they get told to update it in the portal.
  if (!existing) {
    after(async () => {
      const { sendAssignmentCertAlert } = await import('@/lib/notifications')
      await sendAssignmentCertAlert(admin, instanceId, instructor_id)
    })
  }

  // The crew is part of the Google event title, so assignments re-sync it.
  after(() => syncCourseCalendar(admin, instanceId))

  revalidatePath(`/admin/courses/${instanceId}`)
  revalidatePath('/admin/courses')
  revalidatePath(`/portal/${instanceId}`)
  revalidatePath('/admin')
}

// What the course pays somebody, changed on the crew row itself. Its own
// action rather than a re-assign: an upsert through assignInstructor would
// re-read who is primary and re-send the "you're staffed" mail on a row that
// has been there for weeks.
export async function setCourseRole(instanceId: string, instructorId: string, role: string) {
  await requireAdmin()
  const admin = createAdminClient()
  const next = asInstanceRole(role)

  // Read the seat they were in before it is overwritten. Being assigned emails
  // them and names the seat; being *moved* between seats said nothing at all, so
  // somebody told "assist" could be made a shadow and find out from their pay.
  // The seat is the wage now — that was the whole point of 219 — which makes a
  // silent change to it a silent change to what their week is worth.
  const { data: before } = await admin
    .from('instance_instructors')
    .select('role')
    .eq('instance_id', instanceId)
    .eq('instructor_id', instructorId)
    .maybeSingle()

  const { error } = await admin
    .from('instance_instructors')
    .update({ role: next })
    .eq('instance_id', instanceId)
    .eq('instructor_id', instructorId)
  if (error) throw new Error(error.message)

  const was = (before?.role ?? null) as string | null
  if (was !== null && was !== next && process.env.RESEND_API_KEY) {
    after(() => notifyRoleChange(admin, instanceId, instructorId, was, next))
  }

  revalidatePath(`/admin/courses/${instanceId}`)
  revalidatePath('/admin/courses')
}


// The primary: who is actually running the course in the field. Any number of
// the crew can be, and nothing stops it being somebody on assist wage — a strong
// assist running a course is a real week, and making them a lead on paper to
// describe it would put the wrong number on their hours.
//
// The last one cannot simply be taken away silently: a course with no primary
// has no task authority and reads as unstaffed, so the caller is told rather
// than left to discover it on the readiness chain.
export async function setPrimary(instanceId: string, instructorId: string, inCharge: boolean) {
  await requireAdmin()
  const admin = createAdminClient()

  const { error } = await admin
    .from('instance_instructors')
    .update({ in_charge: inCharge })
    .eq('instance_id', instanceId)
    .eq('instructor_id', instructorId)
  if (error) throw new Error(error.message)

  // The crew is in the Google event title, and who leads it comes first.
  after(() => syncCourseCalendar(admin, instanceId))

  revalidatePath(`/admin/courses/${instanceId}`)
  revalidatePath('/admin/courses')
  revalidatePath(`/portal/${instanceId}`)
}

export async function removeInstructor(instanceId: string, instructorId: string) {
  await requireAdmin()
  const admin = createAdminClient()

  const { data: removed, error } = await admin
    .from('instance_instructors')
    .delete()
    .eq('instance_id', instanceId)
    .eq('instructor_id', instructorId)
    .select('id')

  if (error) throw new Error(error.message)

  // Told only if this click is the one that took them off — a second click,
  // or a second admin, finds no row and stays quiet.
  if ((removed ?? []).length > 0) {
    after(() => notifyRemoval(admin, instanceId, instructorId))
  }

  after(() => syncCourseCalendar(admin, instanceId))

  revalidatePath(`/admin/courses/${instanceId}`)
  // The list draws the crew count and the staffing chip now, so it is one of
  // the pages this changes.
  revalidatePath('/admin/courses')
  revalidatePath(`/portal/${instanceId}`)
  revalidatePath('/admin')
}

// Deletes a course instance. Enrollments, instructor assignments, date
// ranges, and modules cascade away; expense items keep their rows but lose
// the course link (instance_id is on delete set null).
export async function deleteInstance(instanceId: string) {
  await requireAdmin()
  const admin = createAdminClient()

  // Who to tell, and what to tell them, has to be read before the delete —
  // the assignments cascade away with the row.
  const [{ data: course }, recipients] = await Promise.all([
    admin
      .from('course_instances')
      .select('course_type, custom_title, client_name, location, starts_at, ends_at, status')
      .eq('id', instanceId)
      .single(),
    assignedEmails(admin, instanceId),
  ])

  // Remove the mirrored Google event before the row (and its pointers) go.
  await removeCourseEvent(admin, instanceId)

  const { error } = await admin
    .from('course_instances')
    .delete()
    .eq('id', instanceId)

  if (error) throw new Error(error.message)

  // A deleted course reads the same as a cancelled one from the crew's side,
  // and follows the same rule: only a confirmed course is announced going
  // away. An already-cancelled one they have heard about; a tentative one
  // they were never promised.
  if (course && announcesChanges(course.status)) {
    after(async () => {
      const { courseShortName } = await import('@/lib/courses')
      await emailCourseOff(recipients, {
        courseName: courseShortName(course.course_type, course.custom_title),
        client_name: course.client_name,
        location: course.location,
        when: dateRange(course.starts_at, course.ends_at),
      })
    })
  }
  revalidatePath('/admin/courses')
  revalidatePath('/admin/expenses')
}

// ─── Student invite links ─────────────────────────────────────────────────────

// Creates (or rotates) the unique student signup link for a course instance.
// expiresIn: days from now, 'never' for no expiry, or omitted for the default —
// valid through the course plus a week of margin; 30 days from now when the
// course has no end date or already ended.
// When a link should die. Shared by the invite link and the view-only links,
// because "valid until a week after the course" is the same sensible default
// whichever kind you just minted, and two copies of it drift.
async function linkExpiry(instanceId: string, expiresIn?: number | 'never'): Promise<Date | null> {
  const admin = createAdminClient()
  const { data: inst } = await admin
    .from('course_instances')
    .select('ends_at')
    .eq('id', instanceId)
    .single()
  if (!inst) throw new Error('Course not found')

  const dayMs = 24 * 60 * 60 * 1000
  if (expiresIn === 'never') return null
  if (expiresIn != null) {
    if (!Number.isInteger(expiresIn) || expiresIn < 1 || expiresIn > 365) {
      throw new Error('Expiry must be between 1 and 365 days')
    }
    return new Date(Date.now() + expiresIn * dayMs)
  }
  const fromCourseEnd = inst.ends_at
    ? new Date(new Date(inst.ends_at + 'T00:00:00').getTime() + 7 * dayMs)
    : null
  return fromCourseEnd && fromCourseEnd.getTime() > Date.now()
    ? fromCourseEnd
    : new Date(Date.now() + 30 * dayMs)
}

// Read-only links to the student page, for people who shouldn't have an
// account: the client's POC, an instructor being sounded out. One row per
// person you send it to, so revoking one doesn't kill the others.
export async function createViewShare(
  instanceId: string,
  label: string,
  expiresIn?: number | 'never'
) {
  const user = await requireAdmin()
  const admin = createAdminClient()

  const expires = await linkExpiry(instanceId, expiresIn)
  const { error } = await admin.from('course_view_shares').insert({
    instance_id: instanceId,
    label: label.trim().slice(0, 120) || null,
    created_by: user.id,
    expires_at: expires ? expires.toISOString() : null,
  })
  if (error) throw new Error(error.message)
  revalidatePath(`/admin/courses/${instanceId}`)
}

// Revoked rather than deleted: a link that stopped working is a thing you may
// have to account for later, and a row that is gone answers no questions.
export async function revokeViewShare(shareId: string, instanceId: string) {
  await requireAdmin()
  const admin = createAdminClient()
  const { error } = await admin
    .from('course_view_shares')
    .update({ revoked_at: new Date().toISOString() })
    .eq('id', shareId)
    .eq('instance_id', instanceId)
  if (error) throw new Error(error.message)
  revalidatePath(`/admin/courses/${instanceId}`)
}

// Course staff, not admins only: the student who never signed up turns up at
// the meeting point, and the person standing there is the instructor. Same
// gate as the walk-up waiver code, and no wider than what an instructor on
// this course can already see — the link only ever enrols into this one.
export async function generateInviteLink(instanceId: string, expiresIn?: number | 'never') {
  const { admin } = await requireCourseStaff(instanceId)

  const expires = await linkExpiry(instanceId, expiresIn)

  const { error } = await admin
    .from('course_instances')
    .update({ invite_token: crypto.randomUUID(), invite_expires_at: expires ? expires.toISOString() : null })
    .eq('id', instanceId)

  if (error) throw new Error(error.message)
  revalidatePath(`/admin/courses/${instanceId}`)
  revalidatePath(`/portal/${instanceId}`)
}

export async function revokeInviteLink(instanceId: string) {
  const { admin } = await requireCourseStaff(instanceId)

  const { error } = await admin
    .from('course_instances')
    .update({ invite_token: null, invite_expires_at: null })
    .eq('id', instanceId)

  if (error) throw new Error(error.message)
  revalidatePath(`/admin/courses/${instanceId}`)
  revalidatePath(`/portal/${instanceId}`)
}

export async function removeEnrollment(instanceId: string, enrollmentId: string) {
  await requireAdmin()

  const { error } = await createAdminClient()
    .from('enrollments')
    .delete()
    .eq('id', enrollmentId)
    .eq('instance_id', instanceId)

  if (error) throw new Error(error.message)
  revalidatePath(`/admin/courses/${instanceId}`)
}

// One-click backfill/repair: pushes every course to its correct calendar.
// Used after initial setup and any time the mirrors need reconciling.
export async function syncAllCoursesToCalendar() {
  await requireAdmin()
  const admin = createAdminClient()

  const { calendarSyncEnabled } = await import('@/lib/google-calendar')
  if (!calendarSyncEnabled()) {
    throw new Error('Calendar sync is not configured yet (service account key and calendar IDs)')
  }

  const { data: instances } = await admin
    .from('course_instances')
    .select('id')
    .order('created_at')
  for (const i of instances ?? []) {
    await syncCourseCalendar(admin, i.id)
  }
  revalidatePath('/admin/courses')
}
