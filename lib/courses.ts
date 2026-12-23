import { services, categoryMeta, type ServiceCategory } from './data/services'
import { crewOrder } from '@/lib/staffing-roles'

export type DateBlock = { starts_at: string; ends_at: string }
export type OffDayRange = {
  off_date: string
  end_date?: string | null
  /** The crew travels on this break, so its days are paid travel days rather
      than days off. Absent or false on a break they sit through. */
  travel?: boolean | null
}

/** Every individual date a set of off-day rows covers, ranges expanded. */
function offDates(offDays: OffDayRange[]): Set<string> {
  const out = new Set<string>()
  for (const { off_date, end_date } of offDays) {
    const last = end_date ?? off_date
    for (let d = off_date; d <= last; d = dayShift(d, 1)) out.add(d)
  }
  return out
}

export function computeBlocks(starts_at: string, ends_at: string, offDays: OffDayRange[]): DateBlock[] {
  // Every break skips a teaching day, paid or not: the blocks are about when
  // the course runs, not about who is owed for it.
  const offSet = offDates(offDays)

  const blocks: DateBlock[] = []
  let blockStart: string | null = null
  let blockEnd: string | null = null

  for (let d = starts_at; d <= ends_at; d = dayShift(d, 1)) {
    if (!offSet.has(d)) {
      if (!blockStart) blockStart = d
      blockEnd = d
    } else if (blockStart && blockEnd) {
      blocks.push({ starts_at: blockStart, ends_at: blockEnd })
      blockStart = null
      blockEnd = null
    }
  }

  if (blockStart && blockEnd) blocks.push({ starts_at: blockStart, ends_at: blockEnd })
  return blocks
}

/** The calendar dates a course actually runs, in order, off days removed.
    A schedule day is positional — it has no date of its own, and must not gain
    one, because schedules are saved to the shelf as templates and a template
    day belongs to no calendar. So day N is simply the Nth date the course
    runs, worked out here from the two facts that do know: the course's dates
    and its off days.

    A schedule with more days than the course runs leaves the extras dateless.
    That is a real state — someone drafted six days for a five-day course — and
    the caller shows it rather than guessing. */
export function courseDates(
  starts_at: string | null,
  ends_at: string | null,
  offDays: OffDayRange[]
): string[] {
  if (!starts_at) return []
  const out: string[] = []
  for (const b of computeBlocks(starts_at, ends_at ?? starts_at, offDays)) {
    for (let d = b.starts_at; d <= b.ends_at; d = dayShift(d, 1)) out.push(d)
  }
  return out
}

/** The date each position in a running order falls on. With a Day 0 the first
    position is the day before the course starts, and the rest count from the
    first course date as usual. Only the schedule knows about that day: pay,
    quotes and the calendar read courseDates, which never includes it. */
export function scheduleDates(
  starts_at: string | null,
  ends_at: string | null,
  offDays: OffDayRange[],
  dayZero: boolean
): string[] {
  const dates = courseDates(starts_at, ends_at, offDays)
  return dayZero && starts_at ? [dayShift(starts_at, -1), ...dates] : dates
}

/** What a position in a running order is called: Day 1 first, or Day 0. */
export function scheduleDayNumber(index: number, dayZero: boolean): number {
  return dayZero ? index : index + 1
}

/** A course's two lengths, for anything that has to put a number of days on
    it. `days` is the days somebody is paid for. `calendarDays` is first day to
    last with every break left in, which is what a rental vehicle or a hotel
    room is held for regardless — nobody returns the truck for a weekend.

    `breaksPaid` is the course's one answer about its breaks: the crew stays
    where they are over the weekend and stays on the clock, or they go home and
    are off it. Paid, the two lengths agree. Unpaid, the breaks come off the
    days somebody is paid for and off nothing else.

    Both null until the course has dates: a length nobody knows is not 1. */
export function courseDayCounts(
  starts_at: string | null,
  ends_at: string | null,
  offDays: OffDayRange[],
  breaksPaid: boolean
): { days: number | null; calendarDays: number | null } {
  if (!starts_at || !ends_at) return { days: null, calendarDays: null }
  const calendarDays = Math.max(
    Math.round((Date.parse(ends_at) - Date.parse(starts_at)) / 86_400_000) + 1,
    1
  )
  const off = breaksPaid
    ? 0
    : [...offDates(offDays)].filter((d) => d >= starts_at && d <= ends_at).length
  // A course that is break end to end still costs someone a day to run.
  const days = Math.max(calendarDays - off, 1)
  return { days, calendarDays }
}

const COUNT_WORDS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']

/** How long a course teaches, said the way a quote should say it. The span
    first day to last is the wrong answer the moment a break sits in the
    middle: twelve calendar days with a weekend off is two five-day segments,
    and nobody is being sold twelve days. The quote prints the outside dates
    above this line already, so the segments are what is left to say.

    Null until the course has dates — a length nobody knows is not 1. */
export function trainingDurationPhrase(
  starts_at: string | null,
  ends_at: string | null,
  offDays: OffDayRange[],
  /** A job is not training, so its days are just days. */
  job = false
): string | null {
  const of = job ? '' : ' of training'
  if (!starts_at) return null
  const blocks = computeBlocks(starts_at, ends_at ?? starts_at, offDays)
  if (blocks.length === 0) return null

  const lengths = blocks.map(
    (b) => Math.round((Date.parse(b.ends_at) - Date.parse(b.starts_at)) / 86_400_000) + 1
  )
  if (lengths.length === 1) {
    const n = lengths[0]
    return `${n} day${n === 1 ? '' : 's'}${of}`
  }

  const count = COUNT_WORDS[lengths.length] ?? String(lengths.length)
  // Equal segments are the common shape (a course broken over a weekend), and
  // "two 5-day segments" says it in one phrase. Ragged ones get spelled out
  // in order, because which segment is which is what the reader is after.
  if (lengths.every((n) => n === lengths[0])) {
    return `${count} ${lengths[0]}-day segments${of}`
  }
  const parts = lengths.map((n) => `${n}-day`)
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]} segments${of}`
}

/** The lines a new quote starts its scope with, read off the course. One
    builder for the new quote and for the check that tells a draft its lines
    have fallen behind the course, so the two cannot disagree about wording. */
export function courseScopeBullets(
  course: { starts_at: string | null; ends_at: string | null; max_students: number | null; location: string | null },
  offDays: OffDayRange[],
  job = false
): string[] {
  const duration = trainingDurationPhrase(course.starts_at, course.ends_at, offDays, job)
  return [
    duration ? `Duration: ${duration}` : null,
    course.max_students ? `Participants: up to ${course.max_students} students` : null,
    course.location ? `Location: ${course.location}` : null,
  ].filter((b): b is string => Boolean(b))
}

/** A break, normalised to two dates. The rows in the table say the same thing
    with a nullable end date. Whether the crew is paid through breaks is asked
    once for the whole course, not here — see courseDayCounts. */
export type OffSpan = {
  from: string
  to: string
  /** The crew travels on this break — see instance_off_days.travel. Carried
      through strokes and clamps so painting over a break's edge does not
      quietly forget that its days are travel days. */
  travel?: boolean
}

/** The day n days either side of a yyyy-mm-dd. UTC, so no break lands a day
    out west of Greenwich. */
export function dayShift(d: string, n: number): string {
  const t = new Date(d + 'T00:00:00Z')
  t.setUTCDate(t.getUTCDate() + n)
  return t.toISOString().slice(0, 10)
}

/** What a stroke drawn across from→to leaves the breaks looking like.
 *
 *  Breaks are painted on the course calendar rather than typed as ranges, so
 *  the arithmetic a form left to the person filling it in has to happen
 *  somewhere: a stroke can land on top of breaks already there, and a click in
 *  the middle of a five-day break has to cut it in two.
 *
 *  Painting swallows every break the stroke touches or merely abuts — two
 *  breaks with no working day between them are one break, however they were
 *  drawn.
 *
 *  Erasing removes the stroke's days and keeps whatever ends survive.
 *
 *  Ordered by start date, so the result is comparable to itself. */
export function strokeOffDays(
  spans: OffSpan[],
  from: string,
  to: string,
  paint: boolean
): OffSpan[] {
  if (to < from) [from, to] = [to, from]

  const out = paint
    ? (() => {
        const touched = spans.filter((b) => b.to >= dayShift(from, -1) && b.from <= dayShift(to, 1))
        const rest = spans.filter((b) => !touched.includes(b))
        return [
          ...rest,
          {
            from: touched.reduce((m, b) => (b.from < m ? b.from : m), from),
            to: touched.reduce((m, b) => (b.to > m ? b.to : m), to),
            // One break out of several keeps the answer the several gave. A
            // stroke that lengthens a travel weekend means a longer trip, not
            // a trip nobody takes any more — and losing the flag here would
            // silently drop paid travel days out of the pay plan.
            //
            // Set only when true: everything that reads this treats absent and
            // false as the same answer, so a key saying "not travel" on every
            // ordinary break would be noise in the one shape these are
            // compared by.
            ...(touched.some((b) => b.travel) ? { travel: true as const } : {}),
          },
        ]
      })()
    : spans.flatMap((b) => {
        if (b.to < from || b.from > to) return [b]
        const parts: OffSpan[] = []
        if (b.from < from) parts.push({ ...b, to: dayShift(from, -1) })
        if (b.to > to) parts.push({ ...b, from: dayShift(to, 1) })
        return parts
      })

  return out.sort((a, b) => a.from.localeCompare(b.from))
}

/** Every Saturday–Sunday run strictly inside a course window.
 *
 *  A course that takes weekends off is six or seven clicks of the same gesture,
 *  and a seven-week one is where that stops happening: the breaks get drawn for
 *  the first fortnight and the rest of the course quietly claims to run through
 *  August. So the run the calendar would be painted with is worked out here
 *  instead.
 *
 *  Strictly inside, because an off-day on the first or last day of a course is
 *  a course whose dates are wrong — the same rule addOffDay enforces. A course
 *  that starts on a Saturday keeps that Saturday and the weekend is trimmed to
 *  the Sunday; one that starts on a Sunday has no weekend there at all.
 *
 *  `travel` marks every span it returns, for the common case where the weekend
 *  off is also the weekend somebody drives home. */
export function weekendSpans(starts_at: string, ends_at: string, travel = false): OffSpan[] {
  const first = dayShift(starts_at, 1)
  const last = dayShift(ends_at, -1)
  const out: OffSpan[] = []
  for (let d = first; d <= last; d = dayShift(d, 1)) {
    const wd = new Date(d + 'T00:00:00Z').getUTCDay()
    if (wd !== 0 && wd !== 6) continue
    const open = out[out.length - 1]
    // Saturday into Sunday is one break; a lone Sunday at the start of the
    // window, or a lone Saturday at the end, is its own.
    if (open && open.to === dayShift(d, -1)) open.to = d
    else out.push({ from: d, to: d, ...(travel ? { travel: true as const } : {}) })
  }
  return out
}

/** Breaks trimmed to a course window, for when the window moves under them.
    A break that no longer overlaps the days between the first and last is
    dropped: an off-day outside the course is a day nothing can be said about,
    and every reader of the dates would have to explain it away. */
export function clampOffDays(spans: OffSpan[], starts_at: string, ends_at: string): OffSpan[] {
  const first = dayShift(starts_at, 1)
  const last = dayShift(ends_at, -1)
  if (last < first) return []
  return spans
    .map((b) => ({ ...b, from: b.from < first ? first : b.from, to: b.to > last ? last : b.to }))
    .filter((b) => b.from <= b.to)
}

export { categoryMeta }

// Six of the tactical offerings are "<terrain> Mobility", so the word is pure
// repetition once you're inside the Tactical group — the terrain is the choice.
// Only the grouped picker drops it; everywhere a course name stands on its own
// (calendar events, staffing emails, quotes) keeps the full shortTitle.
const pickerLabel = (shortTitle: string) => shortTitle.replace(/ Mobility$/, '')

export const COURSE_TYPE_OPTIONS = [
  ...(['tactical', 'sar', 'industrial', 'specialty'] as ServiceCategory[]).map(cat => ({
    category: cat,
    label: categoryMeta[cat].label,
    options: services
      .filter(s => s.category === cat)
      .map(s => ({ value: s.slug, label: pickerLabel(s.shortTitle) })),
  })),
]

// ─── Work we are hired to do, rather than to teach ──────────────────────────
//
// Most offerings are courses: somebody enrols, there is a curriculum, a gear
// list and a day-by-day plan. Two are not. A standby rescue is a crew on a
// site for a shift, and TV rigging safety is the same thing on a set — no
// students, nothing to teach, and no kit list to send anybody, because the
// crew brings its own and always has.
//
// Held here as a list of offerings, because for these it is a fact about the
// kind of work and not about the booking: a standby job is never accidentally
// a course, and adding the next one is a line in this array.
//
// A custom booking has no offering to read it off, so it carries its own
// answer in `course_instances.job`, set when it is made. Only a custom one is
// read: a booking retyped in Details to a real course is that course, whatever
// it was made as.
export const JOB_OFFERINGS = ['standby-rescue', 'tv-rigging-safety']

/** Whether this is work we are hired to do rather than a course we teach. */
export function isJob(course_type: string | null | undefined, job?: boolean | null): boolean {
  if (course_type === 'custom') return Boolean(job)
  return Boolean(course_type && JOB_OFFERINGS.includes(course_type))
}

/** What to call one of these on screen. Everything on the course page says
    "course" somewhere, and a standby crew reading about their "course
    details" is being told the page is about something else. */
export function workNoun(course_type: string | null | undefined, job?: boolean | null): 'course' | 'job' {
  return isJob(course_type, job) ? 'job' : 'course'
}

/** The same word to start a sentence with. */
export function WorkNoun(course_type: string | null | undefined, job?: boolean | null): 'Course' | 'Job' {
  return isJob(course_type, job) ? 'Job' : 'Course'
}

export function courseDisplayName(course_type: string, custom_title: string | null): string {
  if (course_type === 'custom') return custom_title ?? 'Custom Course'
  return services.find(s => s.slug === course_type)?.title ?? custom_title ?? course_type
}

export function courseShortName(course_type: string, custom_title: string | null): string {
  if (course_type === 'custom') return custom_title ?? 'Custom Course'
  return services.find(s => s.slug === course_type)?.shortTitle ?? custom_title ?? course_type
}

// Calendar-event title, shared by the Google Calendar sync and the portal
// calendars so an event reads the same in both:
// "Name — Client — Location — Crew first names".
export function courseEventTitle(
  c: {
    course_type: string
    custom_title: string | null
    client_name?: string | null
    location?: string | null
    internal?: boolean | null
    start_time?: string | null
    starts_at?: string | null
    ends_at?: string | null
  },
  crewNames: string[]
): string {
  return [
    courseShortName(c.course_type, c.custom_title),
    c.client_name,
    // A meeting is at the facility every week, and its event has a location
    // field that says so. In the title it was the same words twice.
    isSession(c) ? null : c.location,
    crewNames.join(', ') || null,
  ]
    .filter(Boolean)
    .join(' — ')
}

// A course's start time the way the team writes one — "0900", as on a site's
// usual meeting time. Postgres hands a `time` back as "09:00:00". Null for the
// all-day course nearly every course is.
export function startTimeLabel(t: string | null | undefined): string | null {
  const m = /^(\d{2}):(\d{2})/.exec(t ?? '')
  return m ? `${m[1]}${m[2]}` : null
}

/** An hour on the calendar rather than a course: internal, one day, and given a
    start time — the weekly staff class. Nothing is quoted, packed for or
    scheduled by the day, so its page keeps only who is teaching, the notes,
    the tasks and the files. Read off the row rather than ticked, so the
    twenty-five weeks of a series cannot disagree about what they are. */
export function isSession(c: {
  internal?: boolean | null
  start_time?: string | null
  starts_at?: string | null
  ends_at?: string | null
}): boolean {
  return Boolean(c.internal && sessionTimeLabel(c))
}

/** The hour to print beside a course, which only a one-day one has. A start
    time left on a course whose dates were later stretched to a week says when
    nothing in particular happens, so it is not shown. */
export function sessionTimeLabel(c: {
  start_time?: string | null
  starts_at?: string | null
  ends_at?: string | null
}): string | null {
  return c.starts_at && (!c.ends_at || c.ends_at === c.starts_at) ? startTimeLabel(c.start_time) : null
}

// Whoever is running it first, first names only — the team's long-standing
// manual calendar-event convention. It used to sort on lead wage, which was the
// same list only while a course had one lead.
export function crewFirstNames(crew: { role: string; name: string; in_charge?: boolean | null }[]): string[] {
  return [...crew].sort(crewOrder).map((m) => m.name.split(' ')[0])
}

// Compact display label for a course instance — the human parts (type,
// client, location, date) lead; the PR ref number trails for uniqueness.
// e.g. "Jungle Mobility · Peak Rescue · Casper · Jul 2026 (PR-0002)"
export type InstanceLabelFields = {
  ref_number: number
  course_type: string
  custom_title: string | null
  client_name: string | null
  location: string | null
  starts_at: string | null
}

/** Compact course label for lists that name a row by its course rather than
    describe it: "SPRAT L1 · PR-0123". The client, location and month that
    instanceLabel carries are too long to sit several-to-a-line. */
export function instanceShortLabel(
  i: { ref_number: number; course_type: string; custom_title: string | null }
): string {
  return `${courseShortName(i.course_type, i.custom_title)} · PR-${String(i.ref_number).padStart(4, '0')}`
}

export function instanceLabel(i: InstanceLabelFields): string {
  const parts = [
    courseShortName(i.course_type, i.custom_title),
    i.client_name,
    i.location,
    i.starts_at
      ? new Date(i.starts_at + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
      : null,
  ].filter(Boolean)
  return `${parts.join(' · ')} (PR-${String(i.ref_number).padStart(4, '0')})`
}

/** A course's working days, as the two facts that decide them. */
export type CourseWindow = {
  starts_at: string | null
  ends_at: string | null
  offDays: OffDayRange[]
}

/** The dates two courses both run — the real clash, not merely two windows
    that touch. A course with a week off in the middle is free that week, and
    someone can teach elsewhere in it, so the comparison is day by day rather
    than range against range. Empty when either has no dates yet: a course
    nobody has scheduled cannot clash with anything. */
export function overlappingDates(a: CourseWindow, b: CourseWindow): string[] {
  if (!a.starts_at || !b.starts_at) return []
  const aDays = new Set(courseDates(a.starts_at, a.ends_at, a.offDays))
  return courseDates(b.starts_at, b.ends_at, b.offDays).filter((d) => aDays.has(d))
}

/** A course somebody is already on that runs on this course's days: named,
    and with the days the two share. Both parts are display-ready, and kept
    apart because a dropdown has room for the days alone where a list has room
    for the course as well. */
export type StaffingClash = { course: string; days: string }

/** Every clash this course has, by instructor id. Absent means free. */
export type StaffingConflicts = Record<string, StaffingClash[]>

/** A set of dates written the short way: "Mar 3–5", or "Mar 3–5, Mar 9" when
    there's a gap. Consecutive days join up; the year is left off because
    everything this labels is already sitting next to the course it belongs
    to. Input need not be sorted. */
export function formatDayList(dates: string[]): string {
  const sorted = [...new Set(dates)].sort()
  if (sorted.length === 0) return ''

  const runs: [string, string][] = []
  for (const d of sorted) {
    const last = runs[runs.length - 1]
    if (last && dayShift(last[1], 1) === d) last[1] = d
    else runs.push([d, d])
  }

  const md = (d: string) =>
    new Date(d + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  const day = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-US', { day: 'numeric' })

  return runs
    .map(([from, to]) => {
      if (from === to) return md(from)
      // Same month, so the month is said once: "Mar 3–5", not "Mar 3–Mar 5".
      return from.slice(0, 7) === to.slice(0, 7) ? `${md(from)}–${day(to)}` : `${md(from)}–${md(to)}`
    })
    .join(', ')
}
