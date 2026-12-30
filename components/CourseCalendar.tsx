import Link from 'next/link'
import CalendarChip from './CalendarChip'
import MonthJump from './MonthJump'
import { YM } from '@/lib/month-token'
import { todayHere } from '@/lib/course-clock'
import { CATEGORY_STYLE, OURS_MARK, OURS_MARK_OUTLINE, isOurs, sectorOf } from '@/lib/calendar-colors'

export type CalendarCourse = {
  id: string
  label: string
  status: string
  starts_at: string // yyyy-mm-dd
  ends_at: string
  href?: string // absent → rendered as a non-clickable chip
  category?: string | null // course_category; 'tactical' → military, anything else → civilian
  internal?: boolean // instructor development / CE — ours, no client
  time?: string | null // "0900", office clock — a staff session; absent on an all-day course
  // Where a chip with no href goes instead: the call-in link of an all-staff
  // session, for the people who see it without being on its crew.
  joinHref?: string
  /** The viewer's answer to a meeting: going, not, or not yet. Absent on
      anything that is not a meeting. */
  rsvp?: boolean | null
  /** A meeting week nobody has signed up to teach. */
  noClass?: boolean
  // Optional structured fields for the hover tooltip (falls back to label).
  refNumber?: number
  name?: string
  client?: string | null
  location?: string | null
  crew?: string[]
  /** For an instructor looking at a course they could work and are not on:
      where they stand on it, and whether it still needs anybody. Present, the
      chip opens a card that lets them say they are interested. */
  interest?: {
    /** Their existing answer page, if a row exists. */
    token: string | null
    /** null until they have answered. */
    answer: boolean | null
    needsCrew: boolean
  }
}

function chipStyle(c: CalendarCourse): string {
  const s = CATEGORY_STYLE[sectorOf(c)]
  // The internal hatch rides along with whatever the status draws — a
  // tentative internal day is dashed and hatched, both facts at once.
  const mark = (isOurs(c) ? ` ${OURS_MARK}` : '') + (c.noClass ? ' border-dashed opacity-60' : '')
  const outlineMark = (isOurs(c) ? ` ${OURS_MARK_OUTLINE}` : '') + (c.noClass ? ' border-dashed opacity-60' : '')
  switch (c.status) {
    case 'tentative':
      return `${s.outline} border-dashed${outlineMark}`
    case 'quoted':
      return `${s.outline}${outlineMark}`
    case 'completed':
      return `${s.solid} opacity-60${mark}`
    case 'cancelled':
      return `bg-red-900/50 text-red-300 border-red-900 line-through${mark}`
    default:
      return `${s.solid}${mark}` // confirmed
  }
}

function ymd(d: Date): string {
  return d.toISOString().slice(0, 10)
}

// Server-rendered month grid. Courses render as chips on every day of their
// span; month navigation is plain links (?cal=yyyy-mm).
export default function CourseCalendar({
  month, // 'yyyy-mm'
  courses,
  basePath,
  params,
  category,
  newHref,
  marks,
}: {
  month: string
  courses: CalendarCourse[]
  basePath: string
  params?: Record<string, string> // extra query params to preserve in month-nav links
  category?: string | null // active military/civilian filter (?cat=), toggled via the legend
  newHref?: string // when set, a + beside the arrows opens the new-course form
  // Something to render at the foot of a given day's cell, keyed by date.
  // The timesheet paints its L/T marks through here rather than drawing a
  // second calendar: two grids of the same month that disagree about which
  // Tuesday is which is the failure this avoids.
  marks?: Record<string, React.ReactNode>
}) {
  const catFilter = category === 'military' || category === 'civilian' ? category : null
  // Internal courses are filtered by their own category like any other: the
  // question this asks is which of the month's days are that sector's work,
  // and a CE day blocks the same instructors a client job would.
  const visible = catFilter ? courses.filter((c) => sectorOf(c) === catFilter) : courses

  const navHref = (m?: string) => {
    const q = new URLSearchParams(params)
    if (catFilter) q.set('cat', catFilter)
    if (m) q.set('cal', m)
    const s = q.toString()
    return s ? `${basePath}?${s}` : basePath
  }

  // Legend-checkbox links: next is the category to show alone, or null for
  // both. Always carry the shown month so pages whose calendar panel opens
  // off the ?cal param keep it expanded.
  const catHref = (nextFilter: 'military' | 'civilian' | null) => {
    const q = new URLSearchParams(params)
    q.set('cal', month)
    if (nextFilter) q.set('cat', nextFilter)
    return `${basePath}?${q.toString()}`
  }
  const [y, m] = month.split('-').map(Number)
  const first = new Date(Date.UTC(y, m - 1, 1))
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const leadDays = first.getUTCDay() // Sunday-start grid

  const prev = new Date(Date.UTC(y, m - 2, 1))
  const next = new Date(Date.UTC(y, m, 1))

  // Google-style grid: lead/trail cells carry the adjacent months' real dates
  // (and show their courses) instead of sitting blank.
  const totalCells = Math.ceil((leadDays + daysInMonth) / 7) * 7
  const cells: string[] = Array.from({ length: totalCells }, (_, i) =>
    ymd(new Date(Date.UTC(y, m - 1, i + 1 - leadDays)))
  )

  // The office clock. This calendar is a page of work read from Colorado, not
  // one course in one canyon, and from UTC the ring moved a day early at 6pm.
  const todayStr = todayHere()

  // Google-style multi-day bars: every course keeps one lane for its whole
  // span, so its bar sits at the same height in every week row and other
  // courses stack around it consistently. Greedy assignment, earliest start
  // first; a lane is reusable once its previous occupant has ended.
  const lanes = new Map<string, number>()
  const laneEnds: string[] = []
  for (const c of [...visible].sort(
    (a, b) => a.starts_at.localeCompare(b.starts_at) || a.ends_at.localeCompare(b.ends_at)
  )) {
    let lane = laneEnds.findIndex((end) => end < c.starts_at)
    if (lane === -1) lane = laneEnds.length
    laneEnds[lane] = c.ends_at
    lanes.set(c.id, lane)
  }

  // Every month a course touches, so the jump-to panel can say where the work
  // is. Both callers hand over their whole set with no date bound, so an
  // unmarked month really is an empty one.
  const busyMonths = new Set<string>()
  for (const c of visible) {
    const last = c.ends_at.slice(0, 7)
    for (let cur = c.starts_at.slice(0, 7); cur <= last; ) {
      busyMonths.add(cur)
      const [cy, cm] = cur.split('-').map(Number)
      cur = ymd(new Date(Date.UTC(cy, cm, 1))).slice(0, 7)
    }
  }
  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <MonthJump month={month} busy={[...busyMonths]} hrefTemplate={navHref(YM)} />
        <div className="flex gap-2 text-sm">
          <Link href={navHref(ymd(prev).slice(0, 7))} scroll={false} className="px-2 py-1 bg-zinc-800 hover:bg-zinc-700 rounded text-zinc-300 transition-colors">←</Link>
          <Link href={navHref()} scroll={false} className="px-2 py-1 bg-zinc-800 hover:bg-zinc-700 rounded text-zinc-300 transition-colors text-xs leading-5">Today</Link>
          <Link href={navHref(ymd(next).slice(0, 7))} scroll={false} className="px-2 py-1 bg-zinc-800 hover:bg-zinc-700 rounded text-zinc-300 transition-colors">→</Link>
          {/* Reading the month is when you notice the gap worth filling, and
              the form that fills it was two pages away. Not offered on the
              courses page, where it sits directly above this calendar. */}
          {newHref && (
            <Link
              href={newHref}
              title="New course"
              className="px-2 py-1 bg-pr-red hover:bg-pr-red-dark rounded text-white transition-colors"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="block my-0.5">
                <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
              </svg>
            </Link>
          )}
        </div>
      </div>

      <div className="grid grid-cols-7 text-[10px] text-zinc-500 uppercase tracking-wide mb-1">
        {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
          <div key={d} className="px-1.5 py-1">{d}</div>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-px bg-zinc-800 border border-zinc-800 rounded-lg overflow-hidden">
        {cells.map((day, i) => {
          const inMonth = day.slice(0, 7) === month
          const active = visible.filter((c) => c.starts_at <= day && day <= c.ends_at)
          // Slot each active course into its lane; gaps stay as invisible
          // spacers so higher lanes keep their vertical position.
          const bySlot: (CalendarCourse | undefined)[] = []
          for (const c of active) bySlot[lanes.get(c.id)!] = c
          return (
            <div
              key={day}
              className={`min-h-20 p-1 flex flex-col ${
                day === todayStr
                  ? 'bg-pr-surface-raised ring-1 ring-inset ring-pr-red-light'
                  : 'bg-zinc-950'
              }`}
            >
              <p
                className={`text-[10px] mb-1 ${
                  day === todayStr
                    ? 'font-bold text-zinc-300'
                    : inMonth
                      ? 'text-zinc-600'
                      : 'text-zinc-700'
                }`}
              >
                {/* Adjacent-month 1sts get a month label so the grid's second
                    "1" is unambiguous, like Google Calendar. */}
                {!inMonth && day.slice(8) === '01'
                  ? new Date(day).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
                  : Number(day.slice(8))}
              </p>
              <div className="space-y-0.5">
                {Array.from(bySlot, (c, lane) => {
                  // A bar (re)starts on the course's first day and at each
                  // week start; with adjacent-month cells filled in, bars run
                  // continuously across month boundaries within a row.
                  const barStartsHere = day === c?.starts_at || i % 7 === 0
                  // Spacer when the lane is empty here, and on the days a bar
                  // continues across — the stretched chip below covers them
                  // visually; the spacer just keeps the lane's vertical slot.
                  if (!c || !barStartsHere) {
                    return (
                      <span key={lane} className="block px-1 py-0.5 border border-transparent text-[10px] leading-tight">
                        {' '}
                      </span>
                    )
                  }
                  // One chip per row per course, rendered on its first day in
                  // the row (true start or week start) and stretched across
                  // every cell it spans — so the label has the full bar's
                  // width and the whole bar is a single hover/click target.
                  const daysToEnd = Math.round((Date.parse(c.ends_at) - Date.parse(day)) / 86_400_000)
                  const span = Math.min(daysToEnd, 6 - (i % 7)) + 1
                  // Every extra spanned cell adds its own width (100% = one
                  // cell's content box) plus the 8px of cell padding and 1px
                  // grid gap crossed at the boundary.
                  const style = span > 1 ? { width: `calc(${span * 100}% + ${(span - 1) * 9}px)` } : undefined
                  const chipClass = [
                    'relative z-10 block px-1 py-0.5 border rounded text-[10px] leading-tight truncate',
                    chipStyle(c),
                    c.href ? 'hover:brightness-125 transition' : '',
                  ].join(' ')
                  return <CalendarChip key={c.id} course={c} style={style} className={chipClass} />
                })}
              </div>
              {/* mt-auto: a mark hangs off the bottom of the cell rather
                  than off the last chip, so a day with two courses and a day
                  with none still line up across the week. */}
              {marks?.[day] && <div className="mt-auto pt-1">{marks[day]}</div>}
            </div>
          )
        })}
      </div>

      {courses.some((c) => c.category !== undefined) && (
        <div className="flex items-center gap-4 mt-2 text-[10px]">
          {/* A key, not a filter: internal is not a third sector but a mark on
              a course that has one, so it is drawn as the hatch it lays over
              the chip rather than as a checkbox nobody can ever check. The
              swatch is a bar, not a 3px square, or the hatch has nowhere to
              repeat and the key stops resembling what it explains. */}
          {visible.some(isOurs) && (
            <span
              className="flex items-center gap-1.5 text-zinc-400"
              title="Internal — not paid work: instructor development, CE, a demo or pro bono, with or without a client. Still counted under its own sector."
            >
              <span className={`w-5 h-3 rounded-sm border border-zinc-700 bg-zinc-800 ${OURS_MARK}`} />
              Internal
            </span>
          )}
          {/* Checkbox semantics: both checked by default; unchecking one
              leaves the other. Unchecking the last checked box flips to the
              other category instead of an empty calendar. */}
          {(['military', 'civilian'] as const).map((k) => {
            const other = k === 'military' ? ('civilian' as const) : ('military' as const)
            const checked = catFilter !== other
            return (
              <Link
                key={k}
                href={catHref(checked ? other : null)}
                scroll={false}
                title={checked ? `Hide ${k} courses` : `Show ${k} courses`}
                className={`flex items-center gap-1.5 transition-colors ${
                  checked ? 'text-zinc-300 hover:text-white' : 'text-zinc-600 hover:text-zinc-400'
                }`}
              >
                <span
                  className={`flex items-center justify-center w-3 h-3 rounded-sm border ${
                    checked ? CATEGORY_STYLE[k].swatch : 'border-zinc-600'
                  }`}
                >
                  {checked && (
                    <svg xmlns="http://www.w3.org/2000/svg" width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M20 6 9 17l-5-5" />
                    </svg>
                  )}
                </span>
                {k === 'military' ? 'Military' : 'Civilian'}
              </Link>
            )
          })}
        </div>
      )}
    </div>
  )
}
