import { updateInstanceDetails, applySessionToSeries, addOffDay, removeOffDay } from './actions'
import AutoSaveForm from '@/components/AutoSaveForm'
import OffDayTravelToggle from './OffDayTravelToggle'
import TrashIcon from '@/components/TrashIcon'
import InfoHint from '@/components/InfoHint'
import { CourseTypeSelect } from './CourseTypeSelect'
import CourseJobToggle from './CourseJobToggle'
import MeetingFields from './MeetingFields'
import MeetingInviteSection from './MeetingInviteSection'
import CourseLocationFields from '@/components/CourseLocationFields'
import CourseContactsEditor from '@/components/CourseContactsEditor'
import CourseDatePainter, { type OtherCourse } from '@/components/CourseDatePainter'
import { courseZone, todayIn } from '@/lib/course-clock'
import { computeBlocks, isSession } from '@/lib/courses'

/** An off day as this screen needs it: the range for the arithmetic, and the
    id, because the list next to it removes them. */
export type CourseOffDay = {
  id: string
  off_date: string
  end_date: string | null
  /** The crew travels on this break — paid travel days in the week they fall
      in, rather than days off. See migration 303. */
  travel?: boolean | null
}
import { type CoursePOC } from '@/lib/contacts'
import CoursePlaceContacts, { type PlaceContact } from '@/components/CoursePlaceContacts'
import { type CourseOwner } from '@/lib/course-owner'
import { type Venue } from '@/lib/library'
import { CREW_SEAT_FIELDS, ROLE_TEXT } from '@/lib/staffing-roles'
import ClientPicker from '@/components/ClientPicker'
import { type ClientRow } from '@/lib/clients'

function fmt(d: string) {
  return new Date(d + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
}

export type CourseDetailsRow = {
  course_category: string | null
  course_type: string | null
  custom_title: string | null
  custom_categories: string[] | null
  status: string
  location: string | null
  region: string | null
  venue_id: string | null
  client_name: string | null
  client_id?: string | null
  max_students: number | null
  instructor_slots: number | null
  lead_slots?: number | null
  assist_slots?: number | null
  shadow_slots?: number | null
  starts_at: string | null
  ends_at: string | null
  breaks_paid?: boolean | null
  owner_id?: string | null
  start_time?: string | null
  end_time?: string | null
  series_id?: string | null
  video_url?: string | null
  all_staff?: boolean | null
}

// What a course *is*, as opposed to how it runs: the offering, who asked, who
// to call, how many, when.
//
// A server component, like the curriculum editor and for the same reason — it
// is auto-saving forms bound to server actions, which cannot be built inside a
// client component. Rendered by the admin course editor and, behind the same
// edit control as everything else, by the course page itself.
export default function CourseDetailsEditor({
  contactTitles = {},
  instanceId,
  course,
  contacts,
  placeContacts = [],
  venues,
  offDays,
  others,
  internal,
  owners = [],
  kind = 'course',
  clients = [],
  dateNotice = null,
}: {
  /** The crew-not-told-yet question, when the dates have moved since they
      were last announced. Built by the page, which has the count. */
  dateNotice?: React.ReactNode
  /** The client tree, for the client picker. */
  clients?: ClientRow[]
  instanceId: string
  course: CourseDetailsRow
  contacts: CoursePOC[]
  placeContacts?: PlaceContact[]
  venues: Venue[]
  offDays: CourseOffDay[]
  /** Everything else on the books, for the painter's overlay. */
  others?: OtherCourse[]
  internal: boolean
  /** Everyone who could be put on the hook for this course. Empty for anybody
      who cannot set it, which leaves the field out rather than showing a
      picker that would not save. */
  owners?: CourseOwner[]
  /** Work we are hired to do rather than to teach — a standby shift, a set to
      keep safe. It has no students, so it is not asked for a headcount. */
  kind?: 'course' | 'job'
  /** What each person in the book does, by record. A title is a fact about
      the person, so it is read off them rather than stored on the course. */
  contactTitles?: Record<string, string>
}) {
  const updateDetails = updateInstanceDetails.bind(null, instanceId)
  // A meeting is edited through the short form it was made with. The client,
  // the contact, the headcount and the crew plan are left off rather than
  // emptied: the action writes only the fields a form carries.
  const meeting = isSession({ ...course, internal })
  const addOffDayHere = addOffDay.bind(null, instanceId)

  const blocks = course.starts_at && course.ends_at
    ? computeBlocks(course.starts_at, course.ends_at, offDays)
    : []

  return (
    <div>
      <div className="bg-zinc-900 rounded-lg border border-zinc-800">
      <AutoSaveForm action={updateDetails} className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-6">
        {meeting ? (
          <MeetingFields
            defaultName={course.custom_title ?? ''}
            defaultCategory={course.course_category ?? undefined}
            defaultCustomCategories={course.custom_categories ?? []}
            defaultStartTime={course.start_time ?? ''}
            defaultEndTime={course.end_time ?? ''}
            defaultVideoUrl={course.video_url ?? ''}
            defaultAllStaff={Boolean(course.all_staff)}
            inviteList={<MeetingInviteSection instanceId={instanceId} />}
            applyToSeries={course.series_id ? applySessionToSeries.bind(null, instanceId) : undefined}
          />
        ) : (
          <CourseTypeSelect
            defaultCategory={course.course_category ?? undefined}
            defaultType={course.course_type ?? undefined}
            defaultCustomTitle={course.custom_title ?? ''}
            defaultCustomCategories={course.custom_categories ?? []}
            defaultInternal={internal}
          />
        )}
        {/* Only a custom booking is asked: a typed offering already answers
            it. Its own write, outside the form's fields — see the toggle. */}
        {!meeting && course.course_type === 'custom' && (
          <CourseJobToggle instanceId={instanceId} job={kind === 'job'} />
        )}
        <div>
          <label className="block text-xs text-zinc-400 mb-1">Status</label>
          <select name="status" defaultValue={course.status} className="w-full bg-zinc-800 border border-zinc-700 rounded px-3 py-2 text-sm focus:outline-none focus:border-zinc-500">
            <option value="tentative">Tentative</option>
            <option value="quoted">Quoted</option>
            <option value="confirmed">Confirmed</option>
            <option value="completed">Completed</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </div>
        {meeting && (
          <div>
            <label className="block text-xs text-zinc-400 mb-1">Location</label>
            <input name="location" defaultValue={course.location ?? ''} className="w-full bg-zinc-800 border border-zinc-700 rounded px-3 py-2 text-sm focus:outline-none focus:border-zinc-500" />
          </div>
        )}
        {!meeting && (
          <>
            <CourseLocationFields
              venues={venues}
              defaultRegion={course.region}
              defaultVenueId={course.venue_id}
              defaultLocation={course.location}
            />
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Client / organization</label>
              <ClientPicker clients={clients} defaultId={course.client_id ?? null} />
            </div>
            <CourseContactsEditor initial={contacts} instanceId={instanceId} knownTitles={contactTitles} />
            {/* The locals, kept apart from the client's people above: a
                landowner in that list is a landowner a quote could be
                addressed to. */}
            <div className="sm:col-span-2">
              <CoursePlaceContacts initial={placeContacts} instanceId={instanceId} />
            </div>
          </>
        )}
        {/* Owner, headcount and crew share one row of three, on the same
            columns as the contacts above, so the form reads as a grid. */}
        <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-4 items-start">
          {/* Whose job it is to move this along — get it staffed, get the quote
              out, get it billed, close its books. Not the crew: the crew runs
              the course, this is who chases it. A course with nobody here is
              the one everybody assumes somebody else is driving, so the courses
              list draws the empty state as an alarm rather than as a blank. */}
          {owners.length > 0 && (
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Owner</label>
              <select
                name="owner_id"
                defaultValue={course.owner_id ?? ''}
                className="w-full bg-zinc-800 border border-zinc-700 rounded px-3 py-2 text-sm focus:outline-none focus:border-zinc-500"
              >
                <option value="">No owner</option>
                {owners.map((o) => (
                  <option key={o.id} value={o.id}>{o.name}</option>
                ))}
              </select>
            </div>
          )}
          {/* Nobody enrols on a job, so there is no headcount to set. Left in
              the data where it was already set, because a gear list built for
              ten before somebody changed the type should not quietly re-price
              itself. */}
          {kind === 'course' && !meeting && (
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Max students</label>
              <input name="max_students" type="number" min="1" defaultValue={course.max_students ?? ''} className="w-full bg-zinc-800 border border-zinc-700 rounded px-3 py-2 text-sm focus:outline-none focus:border-zinc-500" />
            </div>
          )}
          {/* The crew, by seat. It was one number, and one number cannot say what
              the people are there to do — which is the first thing an instructor
              asked to work the week wants to know, and the thing that decides
              whether they can say yes at all. The total follows from the boxes
              rather than being a fourth box to keep in step. */}
          {!meeting && (
          <div>
            <label className="flex items-center gap-1 text-xs text-zinc-400 mb-1">
              {kind === 'job' ? 'Crew' : 'Crew plan'}
              <InfoHint text="How many of each the course runs. Each is a wage, and it is what the call-out asks an instructor to accept. Empty means nobody has decided; 0 means there is no room." />
            </label>
            <div className="flex items-center gap-2">
              {CREW_SEAT_FIELDS.map((f) => (
                <label key={f.name} className="flex-1 min-w-0 flex items-center bg-zinc-800 border border-zinc-700 rounded focus-within:border-zinc-500">
                  <span className={`pl-2 text-[10px] font-semibold uppercase tracking-wide ${ROLE_TEXT[f.role]}`}>{f.label}</span>
                  <input
                    name={f.name}
                    type="number"
                    min="0"
                    step="1"
                    defaultValue={(course[f.key] as number | null) ?? ''}
                    className="w-full min-w-0 bg-transparent px-2 py-2 text-sm text-right tabular-nums focus:outline-none"
                  />
                </label>
              ))}
              {/* Read-only, because it is worked out. A fourth box here is how
                  the parts and the total come to disagree. */}
              <span title="Total" className="shrink-0 py-2 text-sm text-zinc-400 tabular-nums">
                = {course.instructor_slots ?? '—'}
              </span>
            </div>
          </div>
          )}
        </div>
      </AutoSaveForm>

      <div className="p-6 pt-5 border-t border-zinc-800">
      <h3 className="text-sm font-semibold text-zinc-300 mb-3">Dates</h3>

      {/* The window and its breaks are one drawing: a course is a run of days
          with pieces taken out of it, and it was never legible as four date
          fields. Painted here, saved as you let go. */}
      <div className="mb-4">
        <CourseDatePainter
          instanceId={instanceId}
          startsAt={course.starts_at}
          endsAt={course.ends_at}
          offDays={offDays ?? []}
          breaksPaid={course.breaks_paid ?? true}
          today={todayIn(courseZone(course.region))}
          others={others}
        />
        {dateNotice && <div className="mt-3">{dateNotice}</div>}
      </div>

      {/* Off days — folded behind a deliberate reveal: most courses run
          straight through, and an exposed date form here invites people
          to mistake it for the course dates. */}
      <details open={(offDays ?? []).length > 0} className="mb-4 group/off">
        <summary className="cursor-pointer list-none text-sm text-zinc-400 hover:text-zinc-200 transition-colors select-none">
          <span className="text-zinc-600 text-xs mr-1.5 inline-block transition-transform group-open/off:rotate-90">▶</span>
          Breaks{(offDays ?? []).length > 0 ? ` (${(offDays ?? []).length})` : ''}
        </summary>
        <div className="mt-3">
        {(offDays ?? []).length > 0 && (
          <div className="space-y-2 mb-3">
            {(offDays ?? []).map(o => {
              const removeOffDayWithArgs = removeOffDay.bind(null, instanceId, o.id)
              const isRange = o.end_date && o.end_date !== o.off_date
              return (
                <div key={o.id} className="flex items-center justify-between gap-2 px-4 py-2 bg-zinc-950/40 border border-zinc-800 rounded-lg">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs text-zinc-500 font-medium">{isRange ? 'Range' : 'Day'}</span>
                    <span className="text-sm">
                      {isRange ? `${fmt(o.off_date)} → ${fmt(o.end_date!)}` : fmt(o.off_date)}
                    </span>
                    {/* Asked per break because the answer differs per break:
                        a long course has weekends somebody drives home on and
                        weekends they stay put, and which week a drive falls in
                        is what decides whether its hours are premium. */}
                    <OffDayTravelToggle
                      instanceId={instanceId}
                      offDayId={o.id}
                      travel={Boolean(o.travel)}
                    />
                  </div>
                  <form action={removeOffDayWithArgs}>
                    <button
                      type="submit"
                      title="Remove this date"
                      aria-label="Remove this date"
                      className="text-sm leading-none text-zinc-600 hover:text-pr-red-light transition-colors"
                    >
                      <TrashIcon />
                    </button>
                  </form>
                </div>
              )
            })}
          </div>
        )}
        {/* The calendar is the way in; this stays for the break months away
            from what is on screen, and for anyone who cannot drag a pointer
            across it. */}
        <details className="group/typed">
          <summary className="cursor-pointer list-none text-xs text-zinc-500 hover:text-zinc-300 transition-colors select-none mb-2">
            <span className="text-zinc-600 mr-1.5 inline-block transition-transform group-open/typed:rotate-90">▶</span>
            Add by date
          </summary>
        <form action={addOffDayHere} className="flex gap-2 flex-wrap items-end p-4 bg-zinc-950/40 border border-dashed border-zinc-700 rounded-lg">
          <div>
            <label className="block text-xs text-zinc-500 mb-1">Start date</label>
            <input name="off_date" type="date" required className="bg-zinc-800 border border-zinc-700 rounded px-3 py-2 text-sm focus:outline-none focus:border-zinc-500" />
          </div>
          <div>
            <label className="block text-xs text-zinc-500 mb-1">End date <span className="text-zinc-600">(optional)</span></label>
            <input name="end_date" type="date" className="bg-zinc-800 border border-zinc-700 rounded px-3 py-2 text-sm focus:outline-none focus:border-zinc-500" />
          </div>
          <button type="submit" className="px-4 py-2 bg-pr-red hover:bg-pr-red-dark text-white rounded text-sm font-medium transition-colors">
            Add
          </button>
        </form>
        </details>
        </div>
      </details>

      {/* Computed blocks preview — only when off-days split the course; a
          single block just repeats the start/end dates above */}
      {blocks.length > 1 && (
        <div className="p-4 bg-zinc-950/40 border border-zinc-800 rounded-lg">
          <p className="text-xs text-zinc-500 mb-2">Calendar blocks ({blocks.length})</p>
          <div className="space-y-1">
            {blocks.map((b, i) => (
              <div key={i} className="text-sm">
                <span className="text-zinc-500 text-xs mr-2">Block {i + 1}</span>
                <span className="font-medium">{fmt(b.starts_at)}</span>
                {b.starts_at !== b.ends_at && <span className="text-zinc-400"> → {fmt(b.ends_at)}</span>}
              </div>
            ))}
          </div>
        </div>
      )}
      </div>

      </div>
    </div>
  )
}
