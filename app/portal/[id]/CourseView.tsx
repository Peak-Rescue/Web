import React, { Suspense } from 'react'
import { after } from 'next/server'
import { notFound } from 'next/navigation'
import { createAdminClient } from '@/lib/supabase/admin'
import { moduleAudience, templateRelevance, materialKind, KIND_META, type LibraryKind } from '@/lib/library'
import { regionLabel } from '@/lib/regions'
import { Linkified } from '@/lib/linkify'
import CourseResourcesSection, { type CourseResource } from '@/app/admin/courses/CourseResourcesSection'
import CourseMapsSection, { type CourseMap } from '@/app/admin/courses/CourseMapsSection'
import CourseAlbumSection from './CourseAlbumSection'
import CourseFilesSection, { type CourseFile } from '@/app/admin/courses/CourseFilesSection'
import CourseMode, { CourseModeProvider, BuildOnly } from './CourseMode'
import CourseCurriculumEditor, { type CurriculumModule } from '@/app/admin/courses/CourseCurriculumEditor'
import CourseGear from '@/app/admin/courses/CourseGear'
import CourseDetailsEditor from '@/app/admin/courses/CourseDetailsEditor'
import CourseStaffingEditor from '@/app/admin/courses/CourseStaffingEditor'
import MeetingInviteSection from '@/app/admin/courses/MeetingInviteSection'
import MeetingAttendance from './MeetingAttendance'
import Link from 'next/link'
import CourseStudentsEditor from '@/app/admin/courses/CourseStudentsEditor'
import StudentInviteSection from '@/app/admin/courses/StudentInviteSection'
import CoursePricingEditor from '@/app/admin/courses/CoursePricingEditor'
import CreateSchedule from './CreateSchedule'
import SaveToShelf from '@/app/admin/schedules/SaveToShelf'
import GearOrderPanel from '@/app/admin/courses/GearOrderPanel'
import { type GearOrder } from '@/lib/gear-orders'
import DeleteInstanceButton from '@/app/admin/courses/DeleteInstanceButton'
import CourseWaiverSection from '@/app/admin/courses/CourseWaiverSection'
import { listWaiverTemplates } from '@/app/admin/courses/waiver-actions'
import { plannedInstructorCount } from '@/lib/estimates'
import { parseContacts, studentEmail } from '@/lib/contacts'
import PhoneText from '@/components/PhoneText'
import { unseenSections, lastPushToStudents, behindOnPush, type Push } from '@/lib/course-pushes'
import { GEAR_ENTRIES_SELECT, KIT_LABEL, kitSides } from '@/lib/gear'
import { courseCapabilityCategories } from '@/lib/capabilities'
import { GEAR_ENTRY_COLUMNS, gearLabel, gearQuantity, isChoice, placeSets, productName } from '@/lib/gear'
import { courseDisplayName, computeBlocks, scheduleDates, courseEventTitle, isJob, isSession, sessionTimeLabel, startTimeLabel, workNoun, WorkNoun } from '@/lib/courses'
import { crewOrder, crewPlanOf, crewPlanSummary } from '@/lib/staffing-roles'
import CourseTasksPanel, { type CourseTask, type TaskPerson } from '@/components/CourseTasksPanel'
import PdfLink from '@/components/PdfLink'
import { ForPill } from '@/components/AudiencePills'
import GearReview, { GearReviewStatus } from '@/components/GearReview'
import GearFold from '@/components/GearFold'
import { loadTasksWithDocs } from '@/lib/course-tasks'
import { LinkIcon, PaperclipIcon } from '@/components/TaskIcons'
import { AudiencePills } from '@/components/AudiencePills'
import CourseNav, { NavPanel } from './CourseNav'
import ViewAsMenu from '@/components/ViewAsMenu'
import { albumsEnabled } from '@/lib/drive-albums'
import CourseUpdates, { type CourseUpdate, type NotifyCounts } from './CourseUpdates'
import CourseNotes from './CourseNotes'
import MeetingDetails from './MeetingDetails'
import type { UpdateAudience } from './update-actions'
import CourseMessages, { type CourseMessage } from './CourseMessages'
import EditInPlace, { DayFold } from './EditableSchedule'
import { FoldHead, FOLD_PANEL } from './FoldIndex'
import AddScheduleDay from './AddScheduleDay'
import ScheduleOverviewFields from './ScheduleOverviewFields'
import ScheduleDayCard from '@/app/admin/schedules/ScheduleDayCard'
import { DayOrder, DayPosition } from '@/app/admin/schedules/DayOrder'
import type { ScheduleDay as EditableDay } from '@/app/admin/schedules/types'
import WaiverPanel from './WaiverPanel'
import RentalSizesSection from './RentalSizesSection'
import WaiverQrPanel, { type WaiverQr } from '@/components/WaiverQrPanel'
import UnmatchedWaivers from '@/components/UnmatchedWaivers'
import { loadUnmatchedWaivers } from '@/lib/waiver-data'
import { loadStudentWaiver } from '@/lib/waiver-data'
import { dateChangeAudience, notifyCountsFrom } from '@/lib/course-notify'
import DateChangeNotice from './DateChangeNotice'
import { meetingDayPassed, resolveDayMeeting } from '@/lib/meeting-details'
import { ChipRow } from '@/components/LinkChip'
import { Section, SubHead, InstructorCard, StudentCard, BETWEEN_BLOCKS, SECTION_LABEL, type SectionKey } from './sections'
import { PURPOSE_META, PURPOSE_ORDER, linkLabel, type CourseLink } from '@/lib/course-links'
import { courseZone, todayIn } from '@/lib/course-clock'

// Status is a sales/ops state — "quoted", "confirmed" — and means nothing to a
// student, who by definition only sees courses they're enrolled on. The one
// exception is cancelled, which they do need to know.
const STATUS_LABEL: Record<string, string> = {
  tentative: 'Tentative',
  quoted:     'Quoted',
  confirmed:  'Confirmed',
  completed:  'Completed',
  cancelled:  'Cancelled',
}

// Chips, coloured by who a thing reaches.
//
// Amber is instructors and teal is students — the same two colours the
// audience pills have used since they replaced three vocabularies with one, so
// a map held back here reads as the same state as an unlit Students pill in
// the editor. Only the held-back state changes colour; the ordinary chip keeps
// whatever its section already looked like, which is why maps stay teal and
// links stay zinc rather than every chip on the page turning into a status.
//
// Both states name their audience, and only the team is shown either. One tag
// and one silence was read as a discrepancy rather than a pair, and it left
// the other half of the answer resting on whoever had typed "Student Map"
// into a title — a second source of truth that agrees with the column
// controlling visibility right up until someone changes one of them.
// What each level is called where somebody reads it. The schema says site,
// venue, region; the person reading says canyon, venue, state.
const LEVEL_WORD: Record<string, string> = { site: 'canyon', venue: 'venue', region: 'state' }

const CHIP = {
  instructors: {
    chip: 'border-violet-900 bg-violet-950/40 text-violet-300',
    hover: 'hover:text-violet-100 hover:border-violet-700',
    tail: 'text-violet-400/70',
  },
  maps: {
    chip: 'border-teal-800 bg-teal-950/40 text-teal-300',
    hover: 'hover:text-teal-100',
    tail: 'text-teal-600/80',
  },
  links: {
    chip: 'border-zinc-700 bg-zinc-900 text-zinc-300',
    hover: 'hover:text-white hover:border-zinc-500',
    tail: 'text-teal-500/70',
  },
} as const

const ITEM_ICON: Record<string, React.ReactElement> = {
  video: (
    <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-zinc-400 mt-0.5">
      <path d="M15 10l4.553-2.069A1 1 0 0 1 21 8.82v6.361a1 1 0 0 1-1.447.894L15 14M3 8a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8z"/>
    </svg>
  ),
  doc: (
    <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-zinc-400 mt-0.5">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M16 13H8M16 17H8M10 9H8"/>
    </svg>
  ),
  link: (
    <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-zinc-400 mt-0.5">
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>
    </svg>
  ),
}

// Who is looking, decided by whoever let them in. The portal works it out from
// the session; a share link asserts the one role it is allowed to assert. This
// component never asks — being handed a viewer is what makes the same page
// renderable for someone with no account at all.
export type Viewer = {
  // Null for a share link. Everything personal — the unread dot, "your own post
  // isn't news to you" — is keyed on this, so a guest simply has none of it.
  userId: string | null
  isAdmin: boolean
  isInstructor: boolean
  // What the course pays them — lead, assist or shadow. Display only: it is a
  // wage band and grants nothing.
  instructorRole: string | null
  /** Whether they are primary on this course — running it in the field. This is
      what the manage controls hang off, and any number of the crew can be. */
  inCharge: boolean
  // Previewing as someone else. A guest can't preview anything.
  viewAs: 'student' | 'instructor' | null
  /** Their real role, where it has previews under it — what the chip calls
      "you", and null for anyone who gets no chip. */
  viewAsSelf: 'admin' | 'instructor' | null
  /** Which half of the job the jump bar shows an admin. Null means work it out
      from the dates. */
  mode: 'build' | 'teach' | null
  /** A door named in the link, so a mail can send somebody to one. */
  openSection?: string | null
  lastSeenAt: string | null
  /** Here because a meeting is for them, not because they are on it. They read
      what the crew reads and answer whether they are coming; what the crew can
      change, they cannot. */
  audienceOnly?: boolean
}

// A share link's viewer. Named rather than written inline at the call site so
// that widening it is one edit in one place, seen by everyone reviewing it.
export const GUEST: Viewer = {
  userId: null,
  isAdmin: false,
  isInstructor: false,
  instructorRole: null,
  inCharge: false,
  viewAs: null,
  viewAsSelf: null,
  mode: null,
  openSection: null,
  lastSeenAt: null,
}

// Where a curriculum item actually points, or null if it is not drawn at all.
//
// Two rows never appear in the list: one held back to instructors on a screen
// that is not an instructor's, and one with nothing to link to. Both used to
// be decided inline in the render, which was fine until the fold above the
// list started counting what was behind it — a count that includes rows nobody
// draws sends people looking for material that is not there. So the question
// is asked in one place and the count and the list both ask it.
//
// Drive files go through the portal, which streams them with the service
// account: a direct Drive link shows participants Google's request-access page.
function curriculumItemUrl(
  item: {
    url: string | null
    audience?: string | null
    library_items?: unknown
  },
  showTasks: boolean
): string | null {
  const libRaw = item.library_items as unknown
  const lib = (Array.isArray(libRaw) ? libRaw[0] : libRaw) as
    { id: string; url: string | null; audience: string; drive_file_id?: string | null } | null
  const effective = item.audience ?? lib?.audience ?? 'shared'
  if (!showTasks && effective === 'internal') return null
  const isDrive = Boolean(lib?.drive_file_id) || /drive\.google\.com|docs\.google\.com/.test(lib?.url ?? '')
  if (lib && isDrive) return `/api/library/${lib.id}`
  return lib?.url ?? item.url ?? null
}

export default async function CourseView({
  id,
  viewer,
}: {
  id: string
  viewer: Viewer
}) {
  const admin = createAdminClient()

  const { userId, isAdmin, isInstructor, viewAs } = viewer
  const showAsAdmin = viewAs ? false : isAdmin
  const showAsInstructor = viewAs ? viewAs === 'instructor' : isInstructor
  // Instructor preview keeps your real standing on the course, so a primary
  // still gets the manage controls while previewing (just not the admin-only
  // rows). Lead wage grants nothing on its own — three people can be on it and
  // the course still has one person answering for it.
  const canManageTasks = viewAs
    ? viewAs === 'instructor' && viewer.inCharge
    : isAdmin || viewer.inCharge
  // The chip is for whoever has a role under them *on this page*: an admin, or
  // an instructor on this course. Someone merely enrolled here gets none — the
  // student view is already the view they have. The `viewAs` arm is what keeps
  // it drawn once a preview is on, including the preview an instructor turned
  // on somewhere else and then opened a course they are only enrolled in: the
  // chip is the way back out, so it has to survive landing anywhere.
  const showViewAs = Boolean(viewer.viewAsSelf) && (showAsAdmin || showAsInstructor || Boolean(viewAs))

  // Everything else in a second parallel round (roles known, filters set).
  const showTasks = showAsAdmin || showAsInstructor
  // What the crew may change, which somebody here only because a meeting is
  // for them may read but not touch.
  const staffCanEdit = showTasks && !viewer.audienceOnly
  const audienceFilter = showTasks ? null : ['student', 'both']

  let modulesQuery = admin
    .from('course_modules')
    .select('id, title, audience, order, course_items(id, title, type, url, description, order, audience, library_items(id, title, url, kind, audience, drive_file_id))')
    .eq('instance_id', id)
    .order('order')
  if (audienceFilter) {
    modulesQuery = modulesQuery.in('audience', audienceFilter)
  }

  // Started here, awaited far below where their results are first used.
  //
  // Every one of these depends on nothing but the course id and who is
  // looking, both of which are already known — so there is no reason for them
  // to wait behind the round below. Left where they were read, each was one
  // more sequential round trip to Supabase, and an admin opening a course paid
  // for a dozen of them end to end before the first byte of HTML went out.
  // Kicking the promise off here and awaiting it at the point of use keeps the
  // code in the order it is read while collapsing the waiting into one round.
  //
  // A course that turns out not to exist abandons these mid-flight, so each
  // one is marked handled. The await below still rejects — this only stops an
  // abandoned failure from being reported as an unhandled rejection.
  // Settling it to a real promise here also pins each query builder to a single
  // execution: a builder runs its request every time it is awaited, so the one
  // conversion has to happen once, at the start, rather than at each use.
  const keep = <T,>(p: T): Promise<Awaited<T>> => {
    const q = Promise.resolve(p) as Promise<Awaited<T>>
    q.catch(() => {})
    return q
  }

  const curriculumSetupPromise = keep(showTasks
    ? Promise.all([
        admin.from('course_templates')
          .select('id, name, description, course_type, disciplines, is_default, course_template_sections(id, course_template_items(id))')
          .eq('active', true)
          .order('name'),
        admin.from('course_modules').select('title'),
      ])
    : Promise.resolve([{ data: null }, { data: null }] as const))

  const venuesPromise = keep(showAsAdmin
    ? admin.from('venues').select('id, name, region, region_code, client_name, notes, links, contacts, active').order('name')
    : Promise.resolve({ data: null }))

  // Job titles for everyone in the book, so a POC taken from it can say what
  // they do without the title being copied onto the course and freezing.
  // Fetched whole, in this round, rather than by the ids on this course:
  // those are not known until the course itself has loaded, and a query that
  // waits for it costs a round trip to read two short columns.
  const contactTitlesPromise = keep(showAsAdmin
    ? admin.from('contacts').select('id, role')
    : Promise.resolve({ data: null }))

  // Who this course can be pinned on. Admins only, and only for an admin —
  // an instructor cannot hand a course to somebody, so they are not shown a
  // picker that would not save.
  const ownersPromise = keep(showAsAdmin
    ? (async () => (await import('@/lib/course-owner')).loadCourseOwners(admin))()
    : Promise.resolve([]))
  // The client tree, for the client picker in Details. Same round and same
  // gate as the owners: only whoever can edit the details needs it.
  const clientsPromise = keep(showAsAdmin
    ? (async () => {
        const { CLIENT_COLUMNS } = await import('@/lib/clients')
        const { data } = await admin.from('clients').select(CLIENT_COLUMNS)
        return (data ?? []) as import('@/lib/clients').ClientRow[]
      })()
    : Promise.resolve([]))

  // What else is on the books, for the overlay the date painter can put behind
  // this course's window — "is that week free" is asked while the dates are
  // being set, not afterwards. Same round as the venues, and the same gate:
  // the painter only exists for whoever can edit the details.
  const otherCoursesPromise = keep(showAsAdmin
    ? admin
        .from('course_instances')
        .select('id, course_type, custom_title, client_name, location, starts_at, ends_at, course_category, internal')
        .neq('status', 'cancelled')
        .not('starts_at', 'is', null)
        .not('ends_at', 'is', null)
    : Promise.resolve({ data: null }))

  // The catalog and the shelf, for whoever is building this course's lists.
  // Staff, not admins alone, since the people running the course pack it.
  const gearSetupPromise = keep(showTasks
    ? Promise.all([
        admin.from('gear_lists')
          .select(`id, name, audience, intro, students, updated_at, review_requested_at, review_requested_by, reviewed_at, review_note, reviewed_by, review_flagged_at, review_flagged_by, instance_id, is_template, ${GEAR_ENTRIES_SELECT}`)
          .eq('instance_id', id),
        admin.from('gear_items')
          .select('id, name, brand, info, url, category, parent_id, aliases, disciplines')
          .eq('active', true).order('name'),
        admin.from('gear_lists')
          // Entry names come along for the picker's preview — an entry names
          // its own row or points at the catalog, so both are read.
          .select('id, name, description, audience, course_type, disciplines, gear_list_entries(id, name, sort_order, gear_items(name))')
          .eq('is_template', true),
      ])
    : Promise.resolve([{ data: null }, { data: null }, { data: null }] as const))

  const gearRowsPromise = keep(admin
    .from('gear_lists')
    .select(`id, name, audience, intro, students, updated_at, review_requested_at, review_requested_by, reviewed_at, review_note, reviewed_by, review_flagged_at, review_flagged_by, gear_list_entries(id, ${GEAR_ENTRY_COLUMNS}, gear_items(name, brand, url, category), gear_entry_options(sort_order, gear_items(name, brand)))`)
    .eq('instance_id', id))

  // Every schedule this course has, not "one of them". A course is meant to
  // have exactly one, but nothing enforced it, and this read asked for a
  // single row without saying which — so Postgres was free to hand back
  // whichever it liked. A course carrying a stray empty schedule alongside a
  // full one rendered the empty one, which reads on the page as no schedule
  // at all: the template you just applied landed, and the page said "no
  // schedule yet" and offered to apply it again. Ordering alone wouldn't do
  // it either — the fullest schedule is the one that is real, whenever it was
  // made. Picking it here also means the courses already in that state come
  // right on the next load rather than needing a hand.
  const schedRowsPromise = keep(admin
    .from('course_schedules')
    .select('id, name, overview, objectives, day_zero, created_at, schedule_days(id, title, location, site_id, notes, objectives, meeting_point, meeting_point_id, meets_elsewhere, meeting_coords, meeting_time, meeting_links, meeting_attachments, sort_order, meeting_points(id, name, directions, coords, links), sites(id, name, beta, usual_meeting_time, coords, links, venue_id, venues(name, region_code, links), meeting_points(id, name, directions, coords, links)), schedule_blocks(id, parent_id, title, time_label, location, sort_order))')
    .eq('instance_id', id))

  // Weather for a whole state or country, for the days whose place is one.
  // Tiny — one row per region anyone has put anything on — and read in this
  // round rather than after the schedule, because a day's weather is drawn
  // beside its beta and a second round for it would cost the page a trip.
  const regionInfoPromise = keep(admin.from('region_info').select('region_code, links'))

  // What has been sent to this course, for the dot on the door it is behind.
  const pushesPromise = keep(admin
    .from('course_pushes')
    .select('section, audience, pushed_by, pushed_at')
    .eq('instance_id', id)
    .order('pushed_at', { ascending: false })
    .limit(200))

  // When everyone else last opened the course, so the roster can say who has
  // not been back since. Staff only — this says when a person read something,
  // which is not a thing their classmates need to know.
  const viewsPromise = keep(showTasks
    ? admin.from('course_views').select('user_id, last_seen_at').eq('instance_id', id)
    : Promise.resolve({ data: [] }))

  const waiverPromise = keep(userId ? loadStudentWaiver(id, userId) : Promise.resolve(null))

  const [{ data: inst }, { data: offDays }, { data: modules }, { data: instructors }, taskRows, { data: peopleRows }, { data: templateRows }, { data: courseDocRows }, { data: taskDocRows }, { data: mapRows }, { data: resourceRows }, { data: linkRows }, { data: updateRows }, { data: enrollmentRows }, { data: messageRows }] =
    await Promise.all([
      admin.from('course_instances')
        .select('course_type, custom_title, status, location, client_name, client_id, notes, ref_number, starts_at, ends_at, meeting_date, meeting_announced_dates, meeting_point, meeting_time, meeting_links, meeting_attachments, intro, custom_categories, contacts, max_students, instructor_slots, lead_slots, assist_slots, shadow_slots, course_category, internal, invite_token, invite_expires_at, hero_image, hero_position, hero_scale, venue_id, region, place_contacts, waiver_template_id, waiver_token, waiver_token_expires_at, breaks_paid, owner_id, billing_quote_id, start_time, end_time, video_url, all_staff, series_id, job, dates_announced_starts_at, dates_announced_ends_at, asks_rental_sizes')
        .eq('id', id)
        .single(),
      admin.from('instance_off_days')
        .select('id, off_date, end_date, travel')
        .eq('instance_id', id)
        .order('off_date'),
      modulesQuery,
      admin.from('instance_instructors')
        .select('role, in_charge, topic, instructors(name, email, profile_id, slug, active, title, avatar, avatar_position, avatar_scale, show_phone, show_email, profiles(phone))')
        .eq('instance_id', id),
      showTasks ? loadTasksWithDocs(admin, id) : Promise.resolve([]),
      showTasks
        ? admin.from('profiles').select('id, first_name, last_name, role').in('role', ['admin', 'instructor']).order('first_name')
        : Promise.resolve({ data: [] }),
      showTasks
        ? admin.from('course_task_templates').select('id, title, default_line, sort_order').eq('active', true).order('sort_order')
        : Promise.resolve({ data: [] }),
      showTasks
        ? admin.from('course_documents').select('id, path, filename, url, created_at, library_item_id').eq('instance_id', id)
        : Promise.resolve({ data: [] }),
      showTasks
        ? admin.from('course_task_documents').select('id, path, filename, url, created_at, course_tasks!inner(title, instance_id)').eq('course_tasks.instance_id', id)
        : Promise.resolve({ data: [] }),
      // Maps: the team sees every one, students only those shared with them.
      // This reads with the service role, so the audience filter is applied
      // here rather than by RLS.
      (showTasks
        ? admin.from('course_maps').select('id, url, label, audience, audience_overridden, library_item_id, library_items(title, url, audience, library_item_links(url, access, audience))').eq('instance_id', id).order('sort_order')
        : admin.from('course_maps').select('id, url, label, audience, audience_overridden, library_item_id, library_items(title, url, audience, library_item_links(url, access, audience))').eq('instance_id', id).order('sort_order')),
      // The resources shelf — med plan, permits, tech notes for this place.
      // Same audience rule as maps, and read the same way: a student sees
      // only the rows shared with them.
      (showTasks
        ? admin.from('course_resources').select('id, url, label, audience, library_item_id, library_items(id, title, url, kind, audience, venue_id, site_id, region, venues(name), sites(name))').eq('instance_id', id).order('sort_order')
        : admin.from('course_resources').select('id, url, label, audience, library_item_id, library_items(id, title, url, kind, audience, venue_id, site_id, region, venues(name), sites(name))').eq('instance_id', id).eq('audience', 'shared').order('sort_order')),
      // Links added for this delivery — the photo album, the client's
      // paperwork. Same audience rule as maps.
      (showTasks
        ? admin.from('course_links').select('id, url, label, audience, purpose, drive_folder_id').eq('instance_id', id).order('purpose').order('sort_order')
        : admin.from('course_links').select('id, url, label, audience, purpose, drive_folder_id').eq('instance_id', id).eq('audience', 'shared').order('purpose').order('sort_order')),
      // Read whole, filtered below: staff see every update, a student sees the
      // ones addressed to them. Same rule as maps and resources, and applied
      // here for the same reason — this reads with the service role, so RLS
      // isn't the thing standing between a crew-only note and a student.
      admin.from('course_updates')
        .select('id, body, audience, created_at, updated_at, created_by, sent_count, recipient_count, notify_count, emailed_at, links, attachments, profiles(first_name, last_name)')
        .eq('instance_id', id)
        .order('created_at', { ascending: false }),
      // The roster. Staff-only, and the same read answers both questions the
      // page asks of it: who is on the course, and how many inboxes "emails 12
      // students" is promising before the button is pressed.
      showTasks
        ? admin.from('enrollments')
            .select('id, enrolled_at, profiles(first_name, last_name, email, phone)')
            .eq('instance_id', id)
            .order('enrolled_at')
        : Promise.resolve({ data: [] }),
      // The outbox — staff only, and never loaded for a student.
      showTasks
        ? admin.from('course_messages')
            .select('id, subject, body, audience, created_at, recipient_count, sent_count, profiles(first_name, last_name)')
            .eq('instance_id', id)
            .order('created_at', { ascending: false })
        : Promise.resolve({ data: [] }),
    ])

  if (!inst) notFound()

  // Dates that moved since the crew last heard them. Asked here rather than
  // emailed from the date painter, which saves on every drag. The count is
  // its own read, but only for a course with the question open.
  const datesUnannounced = showAsAdmin && inst.status !== 'cancelled' &&
    (inst.starts_at !== inst.dates_announced_starts_at || inst.ends_at !== inst.dates_announced_ends_at)
  const dateNoticePromise = keep(datesUnannounced ? dateChangeAudience(admin, id) : Promise.resolve(0))

  // Work we are hired to do rather than to teach — a standby shift, a set to
  // keep safe. No students, nothing to teach, no kit list to send: what is
  // left is who is on it, where to be, and what it paid. Everything this
  // switches off is switched off because filling it in would be a question
  // nobody on a job has an answer to.
  // Students never see who the course is for. The client is often a unit,
  // and a student signing up does not want their name tied to it on screen.
  const headerClient = showTasks ? (inst.client_name as string | null) : null
  const jobNotCourse = isJob(inst.course_type as string, inst.job as boolean | null)
  // Nearly every section below is shown to staff while it is still empty,
  // because an empty section is where its first contents get added. A staff
  // session is the exception — an hour's class has no gear list to start and
  // no quote to write — so there an empty section is simply not there. One
  // that somebody did fill in still shows, on that week alone.
  const session = isSession(inst)
  const staffSeeEmpty = showTasks && !session
  // And the word for one, for the copy that has to name it.
  const noun = workNoun(inst.course_type as string, inst.job as boolean | null)
  const Noun = WorkNoun(inst.course_type as string, inst.job as boolean | null)

  // Every attachment on the course — task documents (even from completed
  // tasks, where they'd otherwise be folded away) plus general course files —
  // gathered into one glanceable rail for the team. Uploads live in the
  // private task-documents bucket and need signing; links carry their URL.
  type PortalDocRow = { id: string; path: string | null; filename: string | null; url: string | null; created_at: string }
  const docRows: (PortalDocRow & { course_tasks?: unknown })[] = [...(courseDocRows ?? []), ...(taskDocRows ?? [])]
  const docPaths = docRows.map((r) => r.path).filter((p): p is string => Boolean(p))

  // The second and last round. Everything below needed something the round
  // above went and got — the course row, the roster, the schedule — so it
  // could not have been started any earlier; none of it needs anything from
  // the others, so none of it waits for them either. The schedule and the
  // filtered updates are unpacked here rather than where they are read
  // because the reads they gate (signing a morning's files, signing an
  // update's attachments) belong in this round with the rest.
  const [{ data: schedRows }, { data: regionInfoRows }] = await Promise.all([schedRowsPromise, regionInfoPromise])

  // Weather for a region, keyed by code. A day inherits it from the place it
  // is at — the canyon's venue, then that venue's state — rather than anyone
  // pinning the same forecast onto five days of the same course.
  const regionWeather = new Map<string, { url: string; label: string }[]>()
  for (const r of (regionInfoRows ?? []) as { region_code: string; links: { url: string; label: string; kind?: string }[] | null }[]) {
    const w = (r.links ?? []).filter((l) => l.kind === 'weather')
    if (w.length) regionWeather.set(r.region_code, w)
  }

  /** What a day's place says the weather is, read upward: the venue the
      canyon sits in, then the state that venue sits in. Live, not copied —
      a gauge that moves is fixed once. */
  const weatherFor = (site: SchedSite | null): { url: string; label: string }[] => {
    const venue = site?.venues ?? null
    const own = (venue?.links ?? []).filter((l) => l.kind === 'weather')
    const region = venue?.region_code ? regionWeather.get(venue.region_code) ?? [] : []
    return [...own, ...region]
  }

  type SchedBlock = { id: string; parent_id: string | null; title: string; time_label: string | null; location: string | null; sort_order: number }
  type SchedMeetup = { id: string; name: string; directions: string | null; coords: string | null; links: { url: string; label: string }[] | null }
  type SchedSite = { id: string; name: string; beta: string | null; usual_meeting_time: string | null; coords: string | null; links: { url: string; label: string }[] | null; venue_id: string | null; venues: { name: string; region_code: string | null; links: { url: string; label: string; kind?: string }[] | null } | null; meeting_points: SchedMeetup | null }
  type SchedDay = { id: string; title: string; location: string | null; site_id: string | null; sites: SchedSite | null; notes: string | null; objectives: string[] | null; meeting_point: string | null; meeting_point_id: string | null; meets_elsewhere: boolean; meeting_coords: string | null; meeting_points: SchedMeetup | null; meeting_time: string | null; meeting_links: { url: string; label: string }[] | null; meeting_attachments: { path: string; filename: string }[] | null; sort_order: number; schedule_blocks: SchedBlock[] }
  const sched = ((schedRows ?? []) as unknown as {
    id: string; name: string; overview: string | null; objectives: string[]; day_zero: boolean; created_at: string; schedule_days: SchedDay[]
  }[])
    .slice()
    .sort((a, b) =>
      b.schedule_days.length - a.schedule_days.length ||
      Date.parse(b.created_at) - Date.parse(a.created_at))[0]
  const schedDays = [...(sched?.schedule_days ?? [])].sort((a, b) => a.sort_order - b.sort_order)

  type UpdateRow = {
    id: string; body: string; audience: UpdateAudience
    created_at: string; updated_at: string | null; created_by: string | null
    sent_count: number; recipient_count: number; notify_count: number; emailed_at: string | null
    links: { label: string; url: string }[] | null
    attachments: { path: string; filename: string }[] | null
    profiles: { first_name: string | null; last_name: string | null } | null
  }
  const updateRowsTyped = ((updateRows ?? []) as unknown as UpdateRow[])
    .filter((u) => showTasks || u.audience !== 'instructors')

  // The running order is edited here now, by the people running the course —
  // the same rule the writes themselves use, so what the page offers and what
  // the server will accept are the same sentence. A student is never sent any
  // of this, nor the editor's code.
  const canEditSchedule = showTasks && Boolean(sched)

  // Attachments sit in the private bucket, so they're signed here — one call
  // for every update on the page rather than one per file.
  const updatePaths = updateRowsTyped.flatMap((u) => (u.attachments ?? []).map((a) => a.path))
  // The bucket is private, so every morning's files are signed too — in one
  // round for the whole schedule rather than one per day.
  const dayPaths = schedDays.flatMap((d) => (d.meeting_attachments ?? []).map((a) => a.path))
  const sign = (paths: string[]) =>
    paths.length
      ? admin.storage.from('task-documents').createSignedUrls(paths, 3600)
      : Promise.resolve({ data: [] as { path: string | null; signedUrl: string }[] })

  const signedDocsPromise = sign(docPaths)
  const signedUpdateDocsPromise = sign(updatePaths)
  const daySignedPromise = sign(dayPaths)
  // What a promoted resource would be filed under: the venue if this course
  // has one, the region otherwise.
  const venueRowPromise = keep(showTasks && inst.venue_id
    ? admin.from('venues').select('name').eq('id', inst.venue_id).maybeSingle()
    : Promise.resolve({ data: null }))
  // Sites a day can point at, and the meetups it can gather at. Loaded only
  // for the people who can open a day's editor.
  //
  // The schedule's own shape — its overview, adding and removing days, saving
  // back to the shelf — is not here: that went back to the admin course page
  // when the section-level editor did. What a day *contains* is edited on the
  // day; what the schedule *is* is set up once, elsewhere.
  const schedSetupPromise = canEditSchedule
    ? Promise.all([
        // Canyons and crags with beta already written, so a day points at one
        // instead of retyping the place.
        admin.from('sites')
          .select('id, name, kind, beta, meeting_point_id, usual_meeting_time, venue_id, region_code, venues(name, region_code)')
          .eq('active', true)
          .order('name'),
        // Where a day can be told to gather instead of the site's usual.
        admin.from('meeting_points')
          .select('id, name, venue_id, directions, coords, links, venues(name, region_code)')
          .eq('active', true)
          .order('name'),
      ])
    : Promise.resolve([{ data: null }, { data: null }] as const)

  // What this course is, as far as picking a template goes. A custom course
  // has no offering slug worth matching — they all say 'custom' — but it does
  // carry the categories checked when it was set up, and a template is tagged
  // with the same vocabulary. So a canyons-and-mountain custom course is
  // offered both shelves' canyon and mountain templates.
  const courseDisciplines = courseCapabilityCategories(
    inst.course_type as string,
    inst.custom_categories as string[] | null
  )
  const templateCourse = {
    course_type: inst.course_type as string | null,
    categories: courseDisciplines as string[],
  }

  // The shelf's schedules, for starting a course's running order from one.
  // Loaded whenever staff can see the section, including when it is empty —
  // which is the only moment they are any use.
  const { data: schedShelfRows } = showTasks
    ? await admin.from('course_schedules')
        // Day titles come along so the picker can show what a template
        // actually is before it is copied onto the course — reading it after
        // the fact was the only way to find out, and by then it was applied.
        .select('id, name, description, course_type, disciplines, schedule_days(id, title, sort_order)')
        .eq('is_template', true)
        .order('name')
    : { data: null }
  const scheduleShelf = ((schedShelfRows ?? []) as unknown as {
    id: string; name: string; description: string | null; course_type: string | null
    disciplines: string[] | null
    schedule_days: { id: string; title: string | null; sort_order: number }[]
  }[])
    .map((t) => ({
      id: t.id,
      name: t.name,
      description: t.description,
      count: t.schedule_days.length,
      preview: [...t.schedule_days]
        .sort((a, b) => a.sort_order - b.sort_order)
        .map((d) => d.title ?? ''),
      // What this course is, and therefore what the picker offers first.
      relevance: templateRelevance(t, templateCourse),
    }))
    .sort((a, b) => Number(Boolean(b.relevance)) - Number(Boolean(a.relevance)))
  // Who has signed, for the staff roster. Read only when staff are looking and
  // only when the course actually has a waiver to sign — a column of "not
  // signed" on a course that never asked for one is a false alarm.
  const waiverOnCourse = Boolean(inst.waiver_template_id)
  const rosterSigPromise = keep(showTasks && waiverOnCourse
    ? admin
        .from('waiver_signatures')
        .select('id, enrollment_id, identity, signed_at, source, signer_role, guardian_first_name, guardian_last_name')
        .eq('instance_id', id)
        .not('enrollment_id', 'is', null)
        .order('signed_at', { ascending: false })
    : Promise.resolve({ data: [] }))
  // Walk-ups the matcher wouldn't decide on. Loaded for staff beside the QR
  // that creates them, so the person who ran the code is the one who resolves
  // what it couldn't work out.
  const unmatchedPromise = showTasks && waiverOnCourse
    ? loadUnmatchedWaivers(id, admin)
    : Promise.resolve([])
  // The code an instructor holds up at the trailhead, rendered here because
  // that is the page they have open — the admin editor is somewhere they may
  // not be able to reach and, more to the point, aren't standing in front of.
  const waiverQrPromise: Promise<WaiverQr | null> = showTasks && inst.waiver_token
    ? (async () => {
        const url = `${process.env.NEXT_PUBLIC_SITE_URL || 'https://peak-rescue.com'}/waiver/${inst.waiver_token}`
        const QRCode = (await import('qrcode')).default
        return {
          url,
          svg: await QRCode.toString(url, { type: 'svg', margin: 1, width: 148 }),
          expiresAt: (inst.waiver_token_expires_at as string | null) ?? null,
        }
      })()
    : Promise.resolve(null)

  const { data: signedDocs } = await signedDocsPromise
  const docUrl = new Map((signedDocs ?? []).map((s) => [s.path, s.signedUrl]))
  const courseDocs = docRows
    .map((r) => ({
      id: r.id,
      filename: r.filename ?? 'document',
      url: r.url ?? (r.path ? docUrl.get(r.path) : undefined) ?? '#',
      external: Boolean(r.url),
      taskTitle: (r.course_tasks as { title: string } | null | undefined)?.title ?? null,
      created_at: r.created_at,
    }))
    .sort((a, b) => b.created_at.localeCompare(a.created_at))

  // Which album this course has, if any. What is *in* it is loaded separately,
  // behind a Suspense boundary, because that part waits on Google.
  //
  // Students reach this at all only if the album row survived the audience
  // filter above, which is the same gate as every other link on the course.
  const albumRow = ((linkRows ?? []) as CourseLink[]).find((l) => l.drive_folder_id)

  // Links somebody pasted, as opposed to the folder the portal manages.
  //
  // The albums among them belong to the Album section, alongside the folder —
  // "where are the photos" should have one answer on every course, whether its
  // album is ours or somebody's Google Photos from two years ago. What is left
  // is genuinely other: a permit portal, the client's own paperwork.
  const pastedLinks = ((linkRows ?? []) as CourseLink[]).filter((l) => !l.drive_folder_id)
  const linkedAlbums = pastedLinks.filter((l) => l.purpose === 'photos')
  const otherLinks = pastedLinks.filter((l) => l.purpose !== 'photos')

  // Staff always get the album block, because with no album yet it is the only
  // way to make one — there is no create button, the first upload is what
  // creates the folder. Students get it once an album exists and has been
  // shared, and the audience filter on the query above has already decided
  // that. It lives inside Resources rather than as a section of its own: it is
  // material this course produced, filed with the maps and the reference, and
  // it did not earn a tab.
  const hasAlbum =
    (albumsEnabled() && (staffSeeEmpty || Boolean(albumRow))) || linkedAlbums.length > 0

  // Library maps take their title and link from the library item; the edit
  // twin (CalTopo edit URL) is only ever handed to the team.
  // A library item's audience is the ceiling, and it is enforced here rather
  // than trusted from the row: the row can be stale — the item was marked
  // instructors-only after a course shared it — and a stale row must not be
  // what decides a student sees an evac plan.
  // A map's links each carry their own access and audience, so what a viewer
  // gets is decided per link rather than by which column the URL sat in.
  //
  // Two questions, asked in order. Whether this course shows the map to
  // students at all — the library's answer unless somebody deliberately
  // overrode it for this delivery — and then which of its links they may have.
  // Staff see every link; that is what staff means here.
  type MapLink = { url: string; access: 'read' | 'edit'; audience: 'students' | 'instructors' }
  const maps = (mapRows ?? []).map((r) => {
    const item = r.library_items as unknown as {
      title: string; url: string | null; audience?: string
      library_item_links?: MapLink[]
    } | null

    const sharedWithStudents = r.audience_overridden
      ? r.audience === 'shared'
      : item
        ? item.audience === 'shared'
        : r.audience === 'shared'

    // A one-off map typed onto the course has no library entry and so no
    // links of its own: it is a single read link, for whoever the course says.
    const links: MapLink[] = item?.library_item_links?.length
      ? item.library_item_links
      : (item?.url ?? r.url)
        ? [{
            url: (item?.url ?? r.url)!,
            access: 'read',
            audience: sharedWithStudents ? 'students' : 'instructors',
          }]
        : []

    return {
      id: r.id,
      label: item?.title ?? r.label ?? 'Map',
      sharedWithStudents,
      // A course overruling the library hands over the whole map, editable
      // links included — that is what overriding is for. Students being given
      // edit access on one exercise, or staff sitting as students on an
      // internal course, are the cases, and filtering by each link's own
      // audience afterwards would leave the toggle doing nothing at all.
      //
      // Left alone, the library decides twice over: whether students get the
      // map, and then which of its links are theirs.
      links: showTasks
        ? links
        : !sharedWithStudents
          ? []
          : r.audience_overridden
            ? links
            : links.filter((l) => l.audience === 'students'),
    }
  }).filter((m) => m.links.length > 0)

  // The resources shelf. A Drive document goes through the portal's own proxy
  // rather than out to Google — the same rule the curriculum follows, and the
  // only reason a student can open one at all: Drive would send them to the
  // request-access screen.
  const allResources = (resourceRows ?? []).map((r) => {
    const item = r.library_items as unknown as {
      id: string; title: string; url: string | null; kind: string; audience?: string
      venue_id?: string | null; site_id?: string | null; region?: string | null
      venues?: { name: string } | null; sites?: { name: string } | null
    } | null
    const isDrive = /drive\.google\.com|docs\.google\.com/.test(item?.url ?? '')
    return {
      id: r.id,
      label: item?.title ?? r.label ?? 'Document',
      rawKind: item?.kind ?? null,
      kind: item ? KIND_META[item.kind as LibraryKind] ?? null : null,
      url: item && isDrive ? `/api/library/${item.id}` : item?.url ?? r.url,
      internal: r.audience !== 'shared' || item?.audience === 'internal',
      place: item?.sites?.name ?? item?.venues?.name
        ?? (item?.region ? regionLabel(item.region) || item.region : null),
      // Which level it is filed at, not only where. "Zion" could be the
      // venue or a canyon in it, and the difference is the difference
      // between a plan that covers every course that goes there and one
      // that covers a single descent — which is the mistake worth being
      // able to see from here.
      placeLevel: item?.sites?.name ? 'site' : item?.venues?.name ? 'venue' : item?.region ? 'region' : null,
    }
  }).filter((r) => r.url && (showTasks || !r.internal))

  // Split the same way the editors are. The read view was not, so the Maui
  // med plan was listed under Venue and again under Reference — one row, two
  // sections, which is the page disagreeing with itself.
  const venueRead = allResources.filter((r) => r.place)
  const resources = allResources.filter((r) => !r.place)

  // The same rows in the shape the editor wants — unfiltered, and carrying
  // where each one came from. Built only for staff, who are the only people
  // the editor is ever handed to.
  const editableResources: CourseResource[] = !showTasks ? [] : (resourceRows ?? []).map((r) => {
    const item = r.library_items as unknown as {
      title: string; url: string | null; audience?: string; kind?: string
      venue_id?: string | null; site_id?: string | null; region?: string | null
      venues?: { name: string } | null; sites?: { name: string } | null
    } | null
    return {
      id: r.id as string,
      label: item?.title ?? (r.label as string | null) ?? 'Document',
      url: item?.url ?? (r.url as string | null),
      // Read through the same ceiling the page reads through, so a pill can
      // never claim students while the row under it says instructors.
      audience: (item?.audience === 'internal' ? 'internal' : r.audience) as CourseResource['audience'],
      fromLibrary: Boolean(r.library_item_id),
      libraryItemId: (r.library_item_id as string | null) ?? null,
      // So the section can say whether the course's med plan is here, which
      // is the one resource every course is supposed to have.
      kind: item?.kind ?? null,
      // Where the library row is filed, when it is filed somewhere. A med
      // plan for Maui is venue material that happens to be on this course;
      // it reads in the Venue section rather than with the manuals.
      place: item?.sites?.name ?? item?.venues?.name
        ?? (item?.region ? regionLabel(item.region) || item.region : null),
      libraryLocked: item?.audience === 'internal',
    }
  })

  // The maps in the shape the editor wants: unfiltered, carrying where each
  // came from and what the library says, so a pill here can never claim
  // something the page below it won't do.
  const editableMaps: CourseMap[] = !showTasks ? [] : (mapRows ?? []).map((r) => {
    const item = r.library_items as unknown as {
      title: string; url: string | null; audience: string
      library_item_links?: { access: string; audience: string }[]
    } | null
    return {
      id: r.id as string,
      label: item?.title ?? (r.label as string | null) ?? 'Map',
      url: item?.url ?? (r.url as string | null),
      audience: (r.audience_overridden ? r.audience : item?.audience ?? r.audience) as CourseMap['audience'],
      fromLibrary: Boolean(r.library_item_id),
      libraryItemId: (r.library_item_id as string | null) ?? null,
      libraryAudience: (item?.audience as 'internal' | 'shared' | undefined) ?? null,
      overridden: Boolean(r.audience_overridden),
      // Sharing a map with students only shows them something if one of its
      // links is theirs. Without this the two gates look like one, and turning
      // the first appears to do nothing.
      hasStudentLink: item?.library_item_links?.length
        ? item.library_item_links.some((l) => l.audience === 'students')
        : true,
    }
  })

  const editableFiles: CourseFile[] = !showTasks ? [] : [
    ...(courseDocRows ?? []).map((r) => ({
      id: r.id as string,
      filename: (r.filename as string | null) ?? 'document',
      url: (r.url as string | null) ?? (r.path ? docUrl.get(r.path as string) : undefined) ?? '#',
      source: 'course' as const,
      label: null,
      isLink: Boolean(r.url),
      libraryItemId: (r.library_item_id as string | null) ?? null,
    })),
    ...(taskDocRows ?? []).map((r) => ({
      id: r.id as string,
      filename: (r.filename as string | null) ?? 'document',
      url: (r.url as string | null) ?? (r.path ? docUrl.get(r.path as string) : undefined) ?? '#',
      source: 'task' as const,
      label: (r.course_tasks as unknown as { title: string } | null)?.title ?? null,
      isLink: Boolean(r.url),
    })),
  ]

  // Assigning curriculum happens on the course now, so the pickers need what
  // they pick from: the shapes available for this offering, and the section
  // names already in use so the same one isn't retyped three ways.
  const [{ data: curriculumTplRows }, { data: sectionNameRows }] = await curriculumSetupPromise

  const curriculumTemplates = ((curriculumTplRows ?? []) as unknown as {
    id: string; name: string; description: string | null; course_type: string | null
    disciplines: string[] | null
    course_template_sections: { id: string; course_template_items: { id: string }[] }[]
  }[])
    .map((t) => ({
      id: t.id,
      name: t.name,
      description: t.description,
      sections: t.course_template_sections.length,
      items: t.course_template_sections.reduce((n, sec) => n + sec.course_template_items.length, 0),
      // Why this setup is offered here, on the same terms as the gear and
      // schedule shelves: its own offering, or the discipline that offering
      // implies. An exact course_type compare reached no custom course at all,
      // however many boxes were ticked on it.
      relevance: templateRelevance(t, templateCourse),
    }))
    .sort((a, b) => Number(Boolean(b.relevance)) - Number(Boolean(a.relevance)) || a.name.localeCompare(b.name))

  const knownSectionNames = [...new Set(
    ((sectionNameRows ?? []) as { title: string }[]).map((m) => m.title)
  )].sort((a, b) => a.localeCompare(b))

  const { count: expenseCount } = showAsAdmin
    ? await admin.from('expense_items').select('id', { count: 'exact', head: true }).eq('instance_id', id)
    : { count: 0 }

  const [{ data: gearOrderRows }, { data: ccAdminRows }] = showAsAdmin
    ? await Promise.all([
        admin.from('gear_orders')
          .select('id, instance_id, list_id, es_quote_number, status, accept_token, intro, sent_at, viewed_at, responded_at, responded_name, responded_title, client_note, attachments, gear_order_lines(id, entry_id, name, detail, category, qty_offered, qty_wanted, removed, client_note, admin_note, sort_order)')
          .eq('instance_id', id)
          .order('created_at', { ascending: false }),
        admin.from('profiles').select('id, first_name, last_name, email').eq('role', 'admin').order('first_name'),
      ])
    : [{ data: null }, { data: null }]
  const gearOrders = (gearOrderRows ?? []) as unknown as GearOrder[]
  const adminCcOptions = ((ccAdminRows ?? []) as { id: string; first_name: string | null; last_name: string | null; email: string | null }[])
    .filter((a) => Boolean(a.email))
    .map((a) => ({
      id: a.id,
      name: [a.first_name, a.last_name].filter(Boolean).join(' ') || (a.email as string),
      email: a.email as string,
    }))

  // Which waivers exist to choose from. Admins only — it decides what every
  // student on the course is asked to sign.
  const waiverTemplates = showAsAdmin ? await listWaiverTemplates() : []

  const [{ count: estimateCount }, { count: quoteCount }] = showAsAdmin
    ? await Promise.all([
        admin.from('course_estimates').select('id', { count: 'exact', head: true }).eq('instance_id', id),
        admin.from('course_quotes').select('id', { count: 'exact', head: true }).eq('instance_id', id),
      ])
    : [{ count: 0 }, { count: 0 }]
  // A course with no students can still be quoted — a consultation is billable
  // work — so this goes only when there is no client either, and stays
  // regardless once anything has been put in it.
  const hasPricing =
    showAsAdmin &&
    (!inst.internal || !!inst.client_name || (estimateCount ?? 0) > 0 || (quoteCount ?? 0) > 0)

  // What a course *is* — the offering, who asked, who to call, how many. Setup
  // rather than delivery, so it is the admin's to change, and loaded only for
  // them.
  const [{ data: venueRows }, { data: otherCourseRows }] = await Promise.all([venuesPromise, otherCoursesPromise])
  const otherCourses = ((otherCourseRows ?? []) as {
    id: string
    course_type: string
    custom_title: string | null
    client_name: string | null
    location: string | null
    starts_at: string
    ends_at: string
    course_category: string | null
    internal: boolean | null
  }[]).map((o) => ({
    id: o.id,
    label: courseEventTitle(o, []),
    starts_at: o.starts_at,
    ends_at: o.ends_at >= o.starts_at ? o.ends_at : o.starts_at,
    category: o.course_category,
    internal: Boolean(o.internal),
    client: o.client_name,
  }))
  const { data: contactTitleRows } = await contactTitlesPromise
  const contactTitles = Object.fromEntries(
    ((contactTitleRows ?? []) as { id: string; role: string | null }[])
      .filter((c) => c.role?.trim())
      .map((c) => [c.id, c.role as string])
  )
  const coursePocs = parseContacts(inst.contacts)
  // The course's own local contacts — the ranger district, the landowner.
  // Read beside the client's people rather than only inside the form that
  // adds them.
  const placeContacts = ((inst.place_contacts ?? []) as {
    name: string
    phone?: string
    email?: string
    contact_id?: string
  }[]).filter((c) => c.name?.trim())

  // Loaded for staff only: the catalog is every item we own, and a student's
  // page has no use for it.
  const [{ data: gearListRows }, { data: gearCatalogRows }, { data: gearTemplateRows }] = await gearSetupPromise

  const gearTemplateOptions = ((gearTemplateRows ?? []) as unknown as {
    id: string; name: string; description: string | null; audience: string
    course_type: string | null; disciplines: string[] | null
    gear_list_entries: { id: string; name: string | null; sort_order: number; gear_items: { name: string } | null }[]
  }[])
    .map((t) => ({
      id: t.id, name: t.name, description: t.description,
      audience: t.audience, entries: t.gear_list_entries.length,
      count: t.gear_list_entries.length,
      badge: t.audience === 'instructor' ? 'instructors' : 'students',
      preview: [...t.gear_list_entries]
        .sort((a, b) => a.sort_order - b.sort_order)
        .map((e) => e.name ?? e.gear_items?.name ?? ''),
      relevance: templateRelevance(t, templateCourse),
    }))
    .sort((a, b) => Number(Boolean(b.relevance)) - Number(Boolean(a.relevance)))

  // Null when neither venue nor region is set, and there is nothing to offer.
  const { data: venueRow } = await venueRowPromise
  const coursePlace: string | null =
    (venueRow?.name as string | undefined) ?? (regionLabel(inst.region as string | null) || null)
  // The same place as the place picker spells it, for filing venue material.
  const coursePlaceValue = inst.venue_id ? `venue:${inst.venue_id}` : inst.region ? `region:${inst.region}` : ''

  const blocks = inst.starts_at && inst.ends_at
    ? computeBlocks(inst.starts_at, inst.ends_at, offDays ?? [])
    : []

  // Only tasks assigned to someone show on the course page, for everyone.
  const tasks: CourseTask[] = taskRows.filter((t) => t.assignees.length > 0)
  // A meeting's teachers, primary first, each with what they are teaching.
  const meetingTeachers = session
    ? [...(instructors ?? [])]
        .sort((a, b) => Number(Boolean(b.in_charge)) - Number(Boolean(a.in_charge)))
        .map((r) => ({
          name: (r.instructors as unknown as { name?: string } | null)?.name ?? 'Instructor',
          topic: ((r as { topic?: string | null }).topic ?? null) as string | null,
        }))
    : []
  const staffedProfileIds = new Set(
    (instructors ?? [])
      .map((r) => (r.instructors as unknown as { profile_id: string | null } | null)?.profile_id)
      .filter(Boolean)
  )
  const taskPeople: TaskPerson[] = (peopleRows ?? [])
    .map((p) => ({
      id: p.id,
      name: [p.first_name, p.last_name].filter(Boolean).join(' '),
      onCourse: p.role === 'admin' || staffedProfileIds.has(p.id),
    }))
    .filter((p) => p.name)

  // "Wed Sep 3" — what a running order needs beside a day number, and no more.
  // No year: the course's own span says it once at the top of the page.
  const fmtDay = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
  // "Aug 24 – 28, 2026" — the month and year said once, no weekday.
  const fmtSpan = (a: string, b: string) => {
    const d = (x: string) => new Date(x + 'T00:00:00')
    const mon = (x: string) => d(x).toLocaleDateString('en-US', { month: 'short' })
    const day = (x: string) => d(x).getDate()
    const yr = (x: string) => d(x).getFullYear()
    if (a === b) return `${mon(a)} ${day(a)}, ${yr(a)}`
    if (yr(a) !== yr(b)) return `${mon(a)} ${day(a)}, ${yr(a)} – ${mon(b)} ${day(b)}, ${yr(b)}`
    if (mon(a) !== mon(b)) return `${mon(a)} ${day(a)} – ${mon(b)} ${day(b)}, ${yr(a)}`
    return `${mon(a)} ${day(a)} – ${day(b)}, ${yr(a)}`
  }

  // The gear list participants get. Instructors see theirs too; students only
  // ever see the student one.
  const { data: gearRows } = await gearRowsPromise
  type GearRow = {
    id: string; name: string; audience: string; intro: string | null
    /** What this list is packed for, when it isn't the course's own maximum. */
    students: number | null
    updated_at: string | null
    review_requested_at: string | null
    /** Who asked. Not shown anywhere — it is what keeps the asker from
        answering their own ask. */
    review_requested_by: string | null
    reviewed_at: string | null
    review_note: string | null
    reviewed_by: string | null
    review_flagged_at: string | null
    review_flagged_by: string | null
    gear_list_entries: {
      id: string; gear_item_id: string | null; name: string | null; note: string | null; url: string | null
      section: string | null; group_type: 'personal' | 'group'; quantity: string | null
      qty_each: number | null; qty_per_students: number | null; sort_order: number
      joined_above: 'and' | 'or' | 'or_if_needed' | null
      gear_items: { name: string; brand: string | null; url: string | null; category: string | null } | null
      gear_entry_options: { sort_order: number; gear_items: { name: string; brand: string | null } | null }[]
    }[]
  }
  const gearAll = (gearRows ?? []) as unknown as GearRow[]

  // Which models sit under each type. A line that ticked nothing accepts any
  // of them, and saying so is the whole point of the catalog — before this the
  // student read a bare "Hand ascender" and had to guess what to buy.
  // Who answered a list, by name rather than by id — a sign-off, a flag, or
  // an opening with no answer at all, which is the state an asker most wants
  // told apart from silence. One round for the reads and one for the names
  // they turn out to need.
  const { data: gearViewRows } = gearAll.length
    ? await admin
        .from('gear_list_views')
        .select('list_id, user_id, last_seen_at')
        .in('list_id', gearAll.map((g) => g.id))
    : { data: [] }
  const gearViews = ((gearViewRows ?? []) as { list_id: string; user_id: string; last_seen_at: string }[])

  // The asker opening their own list is not somebody having looked at it.
  const askedBy = new Map(gearAll.map((g) => [g.id, g.review_requested_by]))
  const lastGearSeen = new Map<string, { user_id: string; last_seen_at: string }>()
  for (const v of gearViews) {
    if (v.user_id === askedBy.get(v.list_id)) continue
    const held = lastGearSeen.get(v.list_id)
    if (!held || new Date(v.last_seen_at) > new Date(held.last_seen_at)) lastGearSeen.set(v.list_id, v)
  }

  const nameIds = [...new Set([
    ...gearAll.map((g) => g.reviewed_by),
    ...gearAll.map((g) => g.review_flagged_by),
    ...[...lastGearSeen.values()].map((v) => v.user_id),
  ].filter(Boolean) as string[])]
  const { data: reviewerRows } = nameIds.length
    ? await admin.from('profiles').select('id, first_name, last_name').in('id', nameIds)
    : { data: [] }
  const reviewerName = new Map(
    ((reviewerRows ?? []) as { id: string; first_name: string | null; last_name: string | null }[])
      .map((p) => [p.id, [p.first_name, p.last_name].filter(Boolean).join(' ').trim() || null])
  )

  // Everything the review line says about one list, worked out once for the
  // two places that draw it — the editor's header and the read view's.
  const reviewOf = (g: GearRow) => ({
    reviewerName: g.reviewed_by ? reviewerName.get(g.reviewed_by) ?? null : null,
    flaggedAt: g.review_flagged_at,
    flaggedByName: g.review_flagged_by ? reviewerName.get(g.review_flagged_by) ?? null : null,
    seenAt: lastGearSeen.get(g.id)?.last_seen_at ?? null,
    seenByName: (() => {
      const seer = lastGearSeen.get(g.id)?.user_id
      return seer ? reviewerName.get(seer) ?? null : null
    })(),
  })
  const reviews = Object.fromEntries(gearAll.map((g) => [g.id, reviewOf(g)]))

  // Every list this reader may see, not one of them picked out of the pile.
  //
  // It used to show a single list — the instructor's if there was one, else
  // whichever came back first — which meant a course with two lists showed one
  // of them, and if the first happened to be an empty one you had to open the
  // editor to find out the course had a gear list at all. The editor always
  // drew them all, so the read view was the only place the second list did not
  // exist. Empty ones are left out here: there is nothing to read on them, and
  // the editor is where an empty list gets filled.
  const gearVisible = gearAll
    .filter((g) => showTasks || g.audience === 'student')
    .filter((g) => g.gear_list_entries.length > 0)

  const [{ data: schedSiteRows }, { data: schedPointRows }] = await schedSetupPromise

  const schedSites = ((schedSiteRows ?? []) as unknown as {
    id: string; name: string; kind: string | null; beta: string | null; meeting_point_id: string | null; usual_meeting_time: string | null; venue_id: string | null; region_code: string | null; venues: { name: string; region_code: string | null } | null
  }[]).map((s) => ({
    id: s.id, name: s.name, kind: s.kind, beta: s.beta,
    meeting_point_id: s.meeting_point_id, usual_meeting_time: s.usual_meeting_time,
    venue_id: s.venue_id, venue_name: s.venues?.name ?? null,
    // The venue's state, or the site's own when it sits under no venue.
    venue_region: s.venues?.region_code ?? s.region_code ?? null,
  }))

  // The course's sections mirror the library's shelves, so a row filed under
  // a place reads in the Venue section and a row off the Reference shelf
  // reads in Reference. Before this, a Maui med plan arrived in a section
  // named after a shelf it does not live on.
  const venueResources = editableResources.filter((r) => r.place)
  const shelfResources = editableResources.filter((r) => !r.place)

  const schedMeetingPoints = ((schedPointRows ?? []) as unknown as
    { id: string; name: string; venue_id: string | null; directions: string | null; coords: string | null; links: { url: string; label: string }[] | null; venues: { name: string; region_code: string | null } | null }[])
    .map(({ venues, ...p }) => ({ ...p, venue_name: venues?.name ?? null, region_code: venues?.region_code ?? null }))

  // The editor's shape, not the page's: it wants the days plain, without the
  // site rows the read view joins in to show beta.
  const editableDays = new Map<string, EditableDay>(
    schedDays.map((d) => [d.id, ({
          id: d.id,
          title: d.title,
          location: d.location,
          site_id: d.site_id,
          notes: d.notes,
          objectives: d.objectives ?? [],
          meeting_point: d.meeting_point,
          meeting_point_id: d.meeting_point_id,
          meeting_time: d.meeting_time,
          sort_order: d.sort_order,
          schedule_blocks: d.schedule_blocks ?? [],
        })])
  )

  // Staff see instructor-only sections first — the same order they had in
  // Classroom. Students never receive those sections at all.
  const orderedModules = [...(modules ?? [])].sort((a, b) => {
    const ai = moduleAudience(a.audience) === 'internal' ? 0 : 1
    const bi = moduleAudience(b.audience) === 'internal' ? 0 : 1
    return ai - bi || (a.order as number) - (b.order as number)
  })

  // Which named sections this course actually has — drives both the jump bar
  // and the order things render in, so the two can never disagree.
  // Staff get this block whether or not anything is in it. An unset meeting
  // point is the thing they most need to notice, and hiding it hides the only
  // place they can fix it.
  // A job has no day-by-day plan: a standby crew is on site for a shift, and
  // a running order for it would be a page of one line. The door stays, for
  // the maps and the meeting point — knowing which gate to arrive at is the
  // part of this section a standby shift needs most.
  const hasSchedule = Boolean(sched && schedDays.length > 0) && !jobNotCourse
  // Staff see the section whether or not there is a schedule in it: a course
  // created this morning is exactly the one that needs a running order, and it
  // was the one course you could not start one for from here.
  const hasMapsOrReference = resources.length > 0 || maps.length > 0 || otherLinks.length > 0 || staffSeeEmpty
  // Schedule now holds the maps and the reference shelf as well as the days,
  // so a course with a med plan and no schedule still has somewhere to put it.
  const showSchedule = hasSchedule || staffSeeEmpty || hasMapsOrReference
  const hasOverview = Boolean(sched?.overview) || (sched?.objectives?.length ?? 0) > 0
  // Staff get it whether or not anything is in it: this is where the first
  // section gets added, and a section that appears only once it has contents
  // is one nobody can put contents into.
  // Nothing to teach on a job, so no curriculum and no gear list: the crew
  // brings its own kit and always has, and an empty list of either is a
  // question somebody feels they have to answer.
  const hasCurriculum = (orderedModules.length > 0 || staffSeeEmpty) && !jobNotCourse

  // What is behind each half of Prep, said on the line you decide by.
  //
  // A fold that looks the same whether it holds thirty rows or nothing is a
  // lid, and opening it is the one thing a fold exists to save you. Named
  // contents make it an index instead: two closed lines then carry the shape
  // of the whole of prep, which is what the section was missing — not chrome.
  //
  // Counted as it renders, through the same question the list asks, so the
  // number over the fold and the rows under it cannot disagree.
  //
  // Named parts with their own counts, not one run of prose. A sentence of
  // dot-separated names is the same shape whether it holds four things or
  // twelve — the eye has nothing to land on and no way to tell a big part from
  // a small one. Each part carrying its own number makes the closed fold a
  // thing you read rather than a thing you skim past.
  const curriculumIndex = orderedModules.map((m) => ({
    label: m.title as string,
    count: ((m.course_items ?? []) as { url: string | null; audience?: string | null; library_items?: unknown }[])
      .filter((it) => curriculumItemUrl(it, showTasks)).length,
  }))
  const curriculumItemCount = curriculumIndex.reduce((n, p) => n + p.count, 0)

  // The same index for the gear list: its own headings in the order they are
  // written, and whatever sits under none of them named by the half of the
  // list it is on. A true partition — the parts add up to the total, so the
  // number on the right is never contradicted by the row beneath it.
  const gearIndex: { label: string; count: number }[] = (() => {
    if (gearVisible.length === 0) return []
    // More than one list is its own index: the lists are the parts.
    if (gearVisible.length > 1) {
      return gearVisible.map((g) => ({ label: g.name as string, count: g.gear_list_entries.length }))
    }
    const rows = [...gearVisible[0].gear_list_entries].sort((a, b) => a.sort_order - b.sort_order)
    const parts: { label: string; count: number }[] = []
    const bump = (label: string) => {
      const found = parts.find((p) => p.label === label)
      if (found) found.count += 1
      else parts.push({ label, count: 1 })
    }
    for (const r of rows) bump(r.section?.trim() || KIT_LABEL[r.group_type as 'personal' | 'group'])
    return parts
  })()
  const hasGear = gearVisible.length > 0
  // Staff get the section with no list in it, because that is where the first
  // one is made. Same trap the schedule and the waiver had: a course created
  // this morning has none of these, and a section that only appears once it
  // has contents is one nobody can put contents into.
  const showGear = (hasGear || staffSeeEmpty) && !jobNotCourse
  // Staff get the section whether or not anything is in it: it is where the
  // first resource and the first file get added, and a section that appears
  // only once it has contents is one nobody can put contents into.
  // Staff get the notes section whether or not there is anything in it — it is
  // where the first note gets written, and an empty section that says so beats
  // sending someone to the admin editor to type one line.
  const hasNotes = showTasks
  // Everyone on the course sees updates; staff also get the box to write one,
  // so the section shows for them even when there's nothing posted yet.
  const { data: signedUpdateDocs } = await signedUpdateDocsPromise
  const updateDocUrl = new Map((signedUpdateDocs ?? []).map((s) => [s.path, s.signedUrl]))

  const courseUpdates: CourseUpdate[] = updateRowsTyped.map((u) => ({
    id: u.id,
    body: u.body,
    audience: u.audience,
    created_at: u.created_at,
    updated_at: u.updated_at,
    created_by: u.created_by,
    sent_count: u.sent_count,
    recipient_count: u.recipient_count,
    notify_count: u.notify_count,
    emailed_at: u.emailed_at,
    links: u.links ?? [],
    attachments: (u.attachments ?? []).map((a) => ({ ...a, url: updateDocUrl.get(a.path) ?? '#' })),
    authorName: [u.profiles?.first_name, u.profiles?.last_name].filter(Boolean).join(' ').trim() || null,
  }))
  // Marked seen after the response goes out, so the write never delays the
  // page. A previewing admin is excluded: a preview is a look at someone
  // else's view, not a visit, and shouldn't clear your own dot.
  if (!viewAs && userId) {
    after(async () => {
      await createAdminClient()
        .from('course_views')
        .upsert(
          { user_id: userId, instance_id: id, last_seen_at: new Date().toISOString() },
          { onConflict: 'user_id,instance_id' }
        )
    })
  }

  // First visit isn't "everything is new" — that would put a dot on a page
  // the reader has never had a chance to fall behind on.
  const lastSeen = viewer.lastSeenAt
  // Your own post isn't news to you — you were there when it was written.
  const isNew = (u: { created_at: string; created_by: string | null }) =>
    Boolean(lastSeen) && u.created_at > lastSeen! && u.created_by !== userId
  const unreadUpdates = courseUpdates.filter(isNew).length

  const { data: pushRows } = await pushesPromise
  const { data: viewRows } = await viewsPromise

  const pushes = (pushRows ?? []) as Push[]
  const unseen = unseenSections(pushes, { lastSeenAt: lastSeen, userId, isStudent: !showTasks })

  // The same question asked of everybody else: if they opened the course right
  // now, would they land on a dot?
  const lastStudentPush = lastPushToStudents(pushes)
  const seenAt = new Map(((viewRows ?? []) as { user_id: string; last_seen_at: string }[])
    .map((v) => [v.user_id, v.last_seen_at]))
  const isBehind = (profileId: string) => behindOnPush(seenAt.get(profileId), lastStudentPush)

  // Any instructor on the course can post, not just the lead — a meeting point
  // moves and the person who needs to say so is the one standing there.
  const canPostUpdates = showTasks
  const courseMessages: CourseMessage[] = ((messageRows ?? []) as unknown as {
    id: string; subject: string; body: string; audience: CourseMessage['audience']; created_at: string
    recipient_count: number; sent_count: number
    profiles: { first_name: string | null; last_name: string | null } | null
  }[]).map((m) => ({
    id: m.id,
    subject: m.subject,
    body: m.body,
    audience: m.audience,
    created_at: m.created_at,
    recipient_count: m.recipient_count,
    sent_count: m.sent_count,
    authorName: [m.profiles?.first_name, m.profiles?.last_name].filter(Boolean).join(' ').trim() || null,
  }))
  // Counted by address, not by head: the button says "Send to 5" before an
  // irreversible action, so it has to mean five inboxes. A crew member with no
  // email on file gets no mail and shouldn't be in the number.
  const crewCount = new Set(
    (instructors ?? [])
      .map((r) => (r.instructors as unknown as { email: string | null } | null)?.email)
      .filter(Boolean)
      .map((e) => e!.trim().toLowerCase())
  ).size
  // How many inboxes an update reaches: the students plus the rest of the
  // crew, minus your own — the same set the action emails, worked out here so
  // the button can promise a number before it sends anything.
  const crewEmails = (instructors ?? []).map((r) => r.instructors as unknown as {
    email: string | null; profile_id: string | null
  } | null)
  const ownEmail = crewEmails.find((p) => p?.profile_id && p.profile_id === userId)?.email?.trim().toLowerCase() ?? null

  // The roster, in the order people enrolled. Names come from the profile the
  // student made on the invite link, so a half-filled one is normal and the
  // row says so rather than rendering a blank.
  const roster = ((enrollmentRows ?? []) as unknown as {
    id: string; enrolled_at: string | null
    profiles: { first_name: string | null; last_name: string | null; email: string | null; phone: string | null } | null
  }[]).map((e) => ({
    id: e.id,
    name: [e.profiles?.first_name, e.profiles?.last_name].filter(Boolean).join(' ').trim() || 'Unnamed',
    email: e.profiles?.email ?? null,
    phone: e.profiles?.phone ?? null,
    enrolledAt: e.enrolled_at,
  }))
  const enrolledCount = roster.length

  const [{ data: rosterSigRows }, waiverQr, unmatchedWaivers] =
    await Promise.all([rosterSigPromise, waiverQrPromise, unmatchedPromise])

  // Who is on the course and what their latest signature is, since re-signing
  // supersedes rather than replaces. One model, read by the roster cards — the
  // waiver block keeps the count and nothing else.
  type SigRow = {
    id: string; enrollment_id: string; identity: string; signed_at: string
    source: string; signer_role: string | null
    guardian_first_name: string | null; guardian_last_name: string | null
  }
  const latestSig = new Map<string, SigRow>()
  for (const r of (rosterSigRows ?? []) as SigRow[]) {
    if (!latestSig.has(r.enrollment_id)) latestSig.set(r.enrollment_id, r)
  }
  const signedCount = roster.filter((p) => latestSig.has(p.id)).length

  // Two people on one course under one name. The system's idea of a person is
  // an email address, so somebody who opens the invite link on a device with
  // no session and types their other address takes a second seat as a second
  // person — and the enrollments table, unique on (instance, account), has no
  // way to know. Both rows are marked rather than the newer one, because which
  // is the mistake is a question for whoever knows them; usually it is the one
  // with no waiver against it.
  const nameCounts = new Map<string, number>()
  for (const p of roster) {
    const key = p.name.trim().toLowerCase()
    nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1)
  }
  // 'Unnamed' is what a half-filled profile renders as, not a name two people
  // share, so two of them are not evidence of anything.
  const isDuplicate = (name: string) =>
    name !== 'Unnamed' && (nameCounts.get(name.trim().toLowerCase()) ?? 0) > 1

  const notifyCounts: NotifyCounts = notifyCountsFrom(
    roster.map((r) => r.email),
    crewEmails.map((p) => p?.email),
    ownEmail
  )

  // The viewer's own waiver. Only ever their own — a waiver carries a date of
  // birth and a home address, so the course page shows you yours and nobody
  // else's. Staff track who has signed from the admin side.
  //
  // Being enrolled is the whole gate, and it is enough. Instructors and admins
  // aren't enrolled on the courses they run, so they are never asked; enroll
  // one and they are asked, which is how you get a waiver out of an instructor
  // who is taking the course rather than teaching it.
  //
  // Nothing here reads a job title. A rule about who someone *is* would have to
  // guess at the case this handles by asking what they are *doing on this
  // course*, which the enrollment already says.
  const waiver = await waiverPromise

  const hasUpdates =
    // Staff always: it is where the first post goes.
    (canPostUpdates && staffSeeEmpty) ||
    // Anybody, once something has actually been said.
    courseUpdates.length > 0 ||
    // Anyone on the course, said or not. "Has anything been announced?" is a
    // question a student has before every course, and with four doors the
    // absence of this one is the only answer they get — an Updates tab that
    // comes and goes per course makes the page a different shape each time,
    // and a student who has never seen it does not know announcements happen.
    // An empty feed is a real answer here, unlike an empty state reporting
    // that nothing needs doing.
    (Boolean(userId) && !session) ||
    // The album lives in here now, and a course can have one before anybody
    // has posted a word.
    hasAlbum
  const hasDocuments = showTasks
  // Shown to staff even when empty: "nobody has enrolled yet" is the answer an
  // instructor came for, and a missing section reads as a missing feature. The
  // exception is an internal course, where the attendees are the crew already
  // named at the top of the page — unless somebody did enroll, in which case
  // hiding them would be hiding the truth.
  // No students on a job — it is a staff job, and the client's own people are
  // not on a roster. A waiver still brings the block back if one was somehow
  // attached, because a signature that exists has to be visible.
  // A meeting least of all: everyone who comes is staff, and every course is
  // born with the default waiver attached, so "a waiver is on it" says nothing
  // there. Only somebody actually enrolled brings either block back.
  const hasRoster = session
    ? showTasks && roster.length > 0
    : showTasks && (!inst.internal || roster.length > 0 || waiverOnCourse) && (!jobNotCourse || roster.length > 0 || waiverOnCourse)
  // Notes moved to Details, so the Tasks section stands or falls on tasks —
  // it no longer appears because somebody wrote a note.
  const hasTasks = showTasks && (tasks.length > 0 || canManageTasks)

  // Which calendar date each schedule day falls on. Derived, never stored: a
  // schedule can be saved to the shelf as a template, and a template day
  // belongs to no calendar.
  const runningDates = scheduleDates(
    inst.starts_at as string | null,
    inst.ends_at as string | null,
    offDays ?? [],
    Boolean(sched?.day_zero)
  )
  const dayDates = schedDays.map((_, i) => runningDates[i] ?? null)

  const { data: daySignedRows } = await daySignedPromise
  const daySignedByPath = new Map((daySignedRows ?? []).map((r) => [r.path, r.signedUrl]))

  // Which day it is where the course runs, not where the server is. Read from
  // the server's own clock this rolled over at 6pm in the canyon and at 2pm in
  // Hawaii, which is a day ahead of everyone standing in it.
  //
  // There was a second fold inside each day here — the morning and the route
  // beta stood open today and tomorrow and collapsed the rest of the week, on
  // the grounds that eight open meeting blocks make the one that matters
  // unfindable. But the day itself already folds once it is behind us, so a
  // block that folds a day *ahead* only ever hides a plan someone came to
  // read. One fold per day, on the day, and what is still ahead stays open.
  const todayISO = todayIn(courseZone(inst.region))


  // An admin sees the section whether or not a waiver is set — choosing one
  // is the point, and nobody is asked to sign anything until they do, so an
  // unset waiver is a silent nothing rather than a visible gap.
  //
  // Instructors too, and for the same reason read from the other end: `waiver`
  // is the *viewer's own* waiver, and an instructor is never enrolled, so
  // asking for it hid the whole block from the one person standing at the
  // trailhead. What they need out of it isn't a document to sign — it's the
  // walk-up QR code, and the unmatched signatures it produces. Those have to
  // be reachable on a course where nobody has enrolled yet, because that is
  // exactly the course somebody walks up to.
  const showWaiver = session ? roster.length > 0 && (Boolean(waiver) || showTasks) : Boolean(waiver) || showTasks
  // Staff see the crew whether or not anyone is on it yet — an unstaffed
  // course is the one that needs the section.
  const showStaffing = (instructors ?? []).length > 0 || showTasks

  // Who is on this course, and what it is. Staff get it regardless: an empty
  // one is where they fill it in.
  // Details holds the crew, the roster, the waiver, the notes, the tasks and
  // the files now, so it exists if any of those do. It used to ask only about
  // instructors, which was true when instructors were all it had — and would
  // now hide a student's own waiver on a course nobody has been staffed to.
  const hasDetails = (instructors ?? []).length > 0 || showTasks || showWaiver || hasRoster || showStaffing

  // Building a course and running one are different jobs, and the bar shows
  // one at a time. Build is the sequence a course is assembled in — what the
  // client asked for, what it costs, what they need before they come, and
  // when it runs. Teach is the shortlist you need with a phone in your hand.
  //
  // Both are now four doors rather than nine, because the sections are grouped
  // by when you reach for them rather than by what they are. Pricing is the
  // only one that belongs to a single job: nobody quotes a course from a
  // canyon, and instructors never see it at all.
  //
  // One structure, whichever job you are here for. Three of the four doors sit
  // in the same place in both lists and only the second one changes — Pricing
  // while you build it, Updates while you run it — because that is the slot
  // holding whatever belongs to this job alone. Learn the bar once and flipping
  // the switch moves nothing under your thumb.
  //
  // Read left to right it is one idea both times: what the course is, what
  // this job adds to it, what happens before you go, the day you are standing
  // in. Which is why Schedule is last in Teach despite being the door you open
  // most at a trailhead — on a bottom bar all four are in reach, so its rank
  // costs nothing, and buying consistency with it is cheap.
  const BUILD: SectionKey[] = ['details', 'pricing', 'prep', 'schedule']
  const TEACH: SectionKey[] = ['details', 'updates', 'prep', 'schedule']

  // Which job you are probably here for, so the switch is usually already
  // right and pressing it is a correction.
  //
  // Dates alone are not enough. An admin who is not on the crew is never
  // teaching this course, whatever week it is — they are looking at it, which
  // is build work — and being dropped into Teach on a course somebody else is
  // running hides the half of the page they came for. So it takes both: your
  // name on the crew, and today being one of the days.
  //
  // Strictly one of the days: the evening before is still preparation, and the
  // morning after is already next time.
  const onCrew = Boolean(userId && staffedProfileIds.has(userId))
  const runningNow = Boolean(
    inst.starts_at && (inst.ends_at ?? inst.starts_at) >= todayISO &&
    (inst.starts_at as string) <= todayISO
  )
  const mode: 'build' | 'teach' = viewer.mode ?? (onCrew && runningNow ? 'teach' : 'build')

  // A door has to lead somewhere. While these were jump links a mismatch here
  // was a link to an anchor that wasn't on the page — bad, but survivable.
  // As tabs it is a blank panel, and Details is the one you land on first.
  const present: Record<string, boolean> = {
    details: hasDetails,
    prep: showGear || hasCurriculum,
    schedule: showSchedule,
    updates: hasUpdates,
    pricing: hasPricing,
  }
  // Only an admin gets the two jobs, and only they get the switch. Everyone
  // else is running the course, which is the same list an admin reads while
  // running it. Both lists are built here and the bar picks between them, so
  // pressing the switch is not a trip back to this function.
  const doors = (keys: SectionKey[]) =>
    keys
      .filter((k) => present[k])
      .map((id) => ({
        id,
        // A job's Schedule door holds only the maps and the meeting point, so
        // it says so: a door named for days that has no days behind it is a
        // door people open once.
        label: jobNotCourse && id === 'schedule' ? 'Site' : SECTION_LABEL[id],
        // The whole notification: something was sent behind this door and you
        // have not been back since. Opening it is how you find out what.
        unread: unseen.has(id) || (id === 'updates' && unreadUpdates > 0),
      }))
  const teachSections = doors(TEACH)
  const buildSections = showAsAdmin ? doors(BUILD) : null

  // Shown twice: under the painter, where the dates are being dragged, and at
  // the top, where it is still waiting after the editor is closed.
  const spanOrTbd = (a: string | null, b: string | null) => (a ? fmtSpan(a, b ?? a) : 'no dates')
  const dateNoticePeople = await dateNoticePromise
  const dateNotice = datesUnannounced && dateNoticePeople > 0 ? (
    <DateChangeNotice
      instanceId={id}
      was={spanOrTbd(inst.dates_announced_starts_at, inst.dates_announced_ends_at)}
      now={spanOrTbd(inst.starts_at, inst.ends_at)}
      people={dateNoticePeople}
    />
  ) : null

  return (
    <main className="min-h-screen bg-zinc-950 text-white pt-16 md:pt-20">
      {/* Wider than it was.
          3xl is a reading measure, and it was the right one when this page was
          mostly prose — an intro, some notes, a feed of updates. It has since
          grown tables: a gear list with two right-aligned numeric columns, a
          schedule of days, a roster. Those want room, and on a wide screen the
          page was leaving half of it empty while the numbers it exists to show
          were crushed into 9rem at the far right.

          5xl matches the other dense pages in the portal — the courses list and
          the library — so the portal stops changing width depending which door
          you came through. The prose that still wants a measure asks for one
          itself, below, rather than the whole page being held to it. */}
      <div className="max-w-5xl mx-auto px-4 py-10">

        {/* Title, dates, status. Not the "Details" anchor any more — that now
            names the block below the nav holding where to meet and who's on
            the course, and an id can only belong to one of them. */}
        <div className="mb-6">
          <div className="flex items-center gap-2 mb-2 text-sm text-zinc-500">
            <span className="font-mono text-xs">PR-{String(inst.ref_number).padStart(4, '0')}</span>
            {(showTasks || inst.status === 'cancelled') && (
              <>
                <span>·</span>
                <span className={inst.status === 'cancelled' ? 'text-red-400' : undefined}>
                  {STATUS_LABEL[inst.status] ?? inst.status}
                </span>
              </>
            )}
          </div>
          <h1 className="text-3xl font-bold">{courseDisplayName(inst.course_type, inst.custom_title)}</h1>

          {/* The three facts that tell you which course this is, on one line
              you can take in without reading: who it is for, where, and when.
              The type is in the title above them.

              They were spread across a grey meta line and two labelled cards,
              so triangulating a course meant scanning three places for three
              small greys. The labels went with them — a client, a place and a
              date range do not need to be told apart. */}
          {(headerClient || inst.location || blocks.length > 0) && (
            <p className="mt-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-base text-zinc-300">
              {headerClient && <span>{headerClient}</span>}
              {headerClient && (inst.location || blocks.length > 0) && <span className="text-zinc-700">·</span>}
              {inst.location && <span>{inst.location}</span>}
              {inst.location && blocks.length > 0 && <span className="text-zinc-700">·</span>}
              {blocks.length > 0 && (
                <span>{fmtSpan(blocks[0].starts_at, blocks[blocks.length - 1].ends_at)}</span>
              )}
            </p>
          )}

          {/* A staff session's hour and where to call in. Nearly every course
              has neither and draws nothing here. */}
          {(sessionTimeLabel(inst) || inst.video_url) && (
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
              {/* The one thing somebody out of town opens this page for, so
                  it is a button and it is first. */}
              {inst.video_url && (
                <a
                  href={inst.video_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 px-4 py-2 bg-pr-red hover:bg-pr-red-dark text-white rounded font-medium text-sm transition-colors"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m22 8-6 4 6 4V8Z" /><rect x="2" y="6" width="14" height="12" rx="2" />
                  </svg>
                  Join video call
                </a>
              )}
              {sessionTimeLabel(inst) && (
                <span className="text-base text-zinc-300">
                  {[startTimeLabel(inst.start_time), startTimeLabel(inst.end_time)].filter(Boolean).join('–')} Mountain
                </span>
              )}
            </div>
          )}

          {/* Who is teaching what, and who is coming. Everyone a meeting is for
              reads this; a week nobody has signed up to teach says so, which
              is also the week no reminder goes out for. */}
          {session && (
            <div className="mt-4 space-y-3">
              <p className="text-sm text-zinc-300">
                {meetingTeachers.length > 0 ? (
                  <>
                    <span className="text-zinc-500">Teaching: </span>
                    {meetingTeachers.map((t) => (t.topic ? `${t.name} — ${t.topic}` : t.name)).join(' · ')}
                  </>
                ) : (
                  <span className="text-amber-300">No class yet</span>
                )}
                {inst.series_id && (
                  <Link href={`/portal/series/${inst.series_id}`} className="ml-3 underline underline-offset-2 text-zinc-400 hover:text-white">
                    Teaching sign-up
                  </Link>
                )}
              </p>
              <MeetingAttendance instanceId={id} allStaff={Boolean(inst.all_staff)} userId={userId} />
            </div>
          )}

          {/* Only when the course breaks around off days, where "Aug 24 – 28"
              would be telling you it runs on days it does not. */}
          {blocks.length > 1 && (
            <p className="mt-1 text-xs text-zinc-500">
              {blocks.map((b) => fmtSpan(b.starts_at, b.ends_at)).join('  ·  ')}
            </p>
          )}

          {dateNotice && <div className="mt-4">{dateNotice}</div>}
        </div>

        <CourseModeProvider initial={mode}>
        <CourseNav
          sections={teachSections}
          buildSections={buildSections}
          storageKey={`course-door:${id}`}
          openSection={viewer.openSection ?? null}
          controls={showAsAdmin || showViewAs ? (
            <>
              {showAsAdmin && <CourseMode />}
              {showViewAs && viewer.viewAsSelf && (
                <ViewAsMenu self={viewer.viewAsSelf} viewAs={viewAs ?? ''} />
              )}
            </>
          ) : null}
        >

        {/* Who is on this course — the welcome, the crew, the roster. Where
            to meet used to be here too, but it is news rather than reference:
            it belongs with the updates, and it belongs out of the way once
            everyone has met. */}
        {hasDetails && (
          <NavPanel id="details">
          <Section id="details">
            <div className="space-y-6">
              {/* What the course is, for the people who set it up. A concise
                  read — the facts you check — with the same edit control
                  everything else on this page has, opening the same form the
                  editor uses rather than sending you to it.

                  Admin-tier: an instructor runs the course, they do not decide
                  what it is or who is paying for it. */}
              {showAsAdmin && (
                <EditInPlace
                  label="Edit details"
                  title={`${Noun} details`}
                  editor={
                    <CourseDetailsEditor
                      instanceId={id}
                      course={inst as unknown as React.ComponentProps<typeof CourseDetailsEditor>['course']}
                      kind={jobNotCourse ? 'job' : 'course'}
                      contacts={coursePocs}
                      contactTitles={contactTitles}
                      placeContacts={placeContacts}
                      venues={(venueRows ?? []) as unknown as React.ComponentProps<typeof CourseDetailsEditor>['venues']}
                      offDays={(offDays ?? []) as unknown as React.ComponentProps<typeof CourseDetailsEditor>['offDays']}
                      others={otherCourses}
                      internal={Boolean(inst.internal)}
                      owners={await ownersPromise}
                      clients={await clientsPromise}
                      dateNotice={dateNotice}
                    />
                  }
                >
                  {/* Two kinds of thing, laid out as two.
                      The client and the two counts are single short values
                      and belong in a row. A contact is a person with
                      any number of ways to reach them, which is a card, not a
                      cell — running "Jon · email · phone · phone" into one
                      grey line is legible for exactly one contact with exactly
                      one number.

                      Both rows auto-fit rather than taking a fixed column
                      count: three facts in a three-column grid filled the row,
                      four left one stranded on a row of its own with a gap
                      beside it.

                      When and where are deliberately absent. They live in the
                      cards above the section nav, which stay on screen while
                      you read the schedule or the gear list — the two facts
                      worth that space, and worth it only because nothing else
                      is competing for it. Repeating them here made two lists
                      of the same facts at the same weight, one screen apart. */}
                  <dl className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-x-6 gap-y-4 text-sm">
                    {([
                      ['Client', inst.client_name as string | null],
                      // A job has no students. A headcount left over from
                      // whoever set it up is not a fact about it.
                      ['Students', !jobNotCourse && inst.max_students ? String(inst.max_students) : null],
                      // The plan, spelled out, and the head count only when
                      // nobody has broken it down — "3" says how many people
                      // will be there and nothing about what they are there to
                      // do, which is the whole reason the seats got names.
                      ['Crew', jobNotCourse ? crewPlanSummary(crewPlanOf(inst)) || (inst.instructor_slots ? String(inst.instructor_slots) : null) : null],
                      ['Crew plan', !jobNotCourse ? crewPlanSummary(crewPlanOf(inst)) || (inst.instructor_slots ? `${inst.instructor_slots} instructors` : null) : null],
                    ] as const).map(([k, v]) => v && (
                      <div key={k}>
                        <dt className="text-[11px] uppercase tracking-wide text-zinc-500 mb-0.5">{k}</dt>
                        <dd className="text-zinc-200">{v}</dd>
                      </div>
                    ))}
                  </dl>

                  {/* The POC is the one thing here nobody can look up: a name
                      and a way to reach them, live rather than as text to copy
                      out. Labelled once for the group — repeating "Contact"
                      over every card is noise once there are three of them. */}
                  {coursePocs.length > 0 && (
                    <div className="mt-5">
                      <p className="text-[11px] uppercase tracking-wide text-zinc-500 mb-2">
                        {coursePocs.length > 1 ? 'Contacts' : 'Contact'}
                      </p>
                      <div className="grid grid-cols-[repeat(auto-fit,minmax(210px,1fr))] gap-x-6 gap-y-4">
                        {coursePocs.map((c, i) => (
                          <div key={i} className="text-sm min-w-0">
                            {/* Named, not numbered. The billing contact is the
                                one card here you might reach for on purpose
                                rather than read past, and without the label
                                it is indistinguishable from a second POC. */}
                            {c.role === 'billing' && (
                              <p className="text-[11px] uppercase tracking-wide text-zinc-500">Billing</p>
                            )}
                            {c.name && <p className="text-zinc-200 truncate">{c.name}</p>}
                            {c.emails.map((em) => (
                              <a
                                key={em}
                                href={`mailto:${em}`}
                                className="block text-zinc-400 hover:text-zinc-100 transition-colors truncate"
                              >
                                {em}
                              </a>
                            ))}
                            {c.phones.map((ph) => (
                              <p key={ph} className="text-zinc-400 tabular-nums truncate">
                                <PhoneText value={ph} format className="hover:text-zinc-100 transition-colors" />
                              </p>
                            ))}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {/* The locals, read the same way as the client's people.
                      They were only visible inside the editor — added to a
                      course and then gone until somebody opened the form to
                      add another, which is how you end up with the ranger's
                      number typed twice. */}
                  {placeContacts.length > 0 && (
                    <div className="mt-5">
                      <p className="text-[11px] uppercase tracking-wide text-zinc-500 mb-2">
                        Local {placeContacts.length > 1 ? 'contacts' : 'contact'}
                      </p>
                      <div className="grid grid-cols-[repeat(auto-fit,minmax(210px,1fr))] gap-x-6 gap-y-4">
                        {placeContacts.map((c, i) => (
                          <div key={i} className="text-sm min-w-0">
                            <p className="text-zinc-200 truncate">{c.name}</p>
                            {c.email && (
                              <a
                                href={`mailto:${c.email}`}
                                className="block text-zinc-400 hover:text-zinc-100 transition-colors truncate"
                              >
                                {c.email}
                              </a>
                            )}
                            {c.phone && (
                              <p className="text-zinc-400 tabular-nums truncate">
                                <PhoneText value={c.phone} format className="hover:text-zinc-100 transition-colors" />
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {!inst.client_name && coursePocs.length === 0 && placeContacts.length === 0 && (
                    <p className="text-xs text-zinc-600">No client or contact yet.</p>
                  )}
                </EditInPlace>
              )}
              {hasNotes && (
                <div className={BETWEEN_BLOCKS}>
                  <SubHead title="Notes" />
                  <CourseNotes instanceId={id} notes={inst.notes} canEdit={staffCanEdit} />
                </div>
              )}
              {/* The structured half of the same workspace. Freeform above,
                  what is left to do below. */}
              {hasTasks && (
                <div className={BETWEEN_BLOCKS}>
                  <SubHead title="Tasks" />
                  <CourseTasksPanel
                    instanceId={id}
                    tasks={tasks}
                    people={taskPeople}
                    suggestions={canManageTasks ? templateRows ?? [] : []}
                    canManage={canManageTasks}
                    currentUserId={userId ?? ''}
                    canFileToLibrary={showAsAdmin}
                  />
                </div>
              )}
            {hasDocuments && (
              <div className={BETWEEN_BLOCKS}>
                {/* Every attachment on the course in one place — uploads,
                    pasted links, and documents that arrived on a task. Adding
                    one here is what makes "put the client's PDF somewhere" a
                    thing you do on the course rather than on another screen. */}
                <EditInPlace
                  label="Edit files"
                  title="Files"
                  editor={staffCanEdit ? <CourseFilesSection instanceId={id} files={editableFiles} /> : null}
                >
                {courseDocs.length === 0 && (
                  <p className="text-xs text-zinc-600">Nothing attached yet.</p>
                )}
                <div className="flex flex-wrap gap-2">
                  {courseDocs.map((d) => (
                    <a
                      key={d.id}
                      href={d.url}
                      target="_blank"
                      rel="noreferrer"
                      title={d.taskTitle ? `From task: ${d.taskTitle}` : d.external ? 'Opens external link' : 'Course file'}
                      className={`inline-flex items-center gap-1.5 max-w-full px-3 py-1.5 rounded-full border text-sm transition-colors ${
                        d.external
                          ? 'bg-teal-500/10 border-teal-500/30 hover:border-teal-400 text-teal-300 hover:text-teal-100'
                          : 'bg-zinc-800 border-zinc-700 hover:border-zinc-500 text-zinc-300 hover:text-white'
                      }`}
                    >
                      {d.external ? <LinkIcon /> : <span className="shrink-0"><PaperclipIcon /></span>}
                      <span className="truncate">{d.filename}</span>
                      {d.external && <span className="text-teal-400/70 shrink-0">↗</span>}
                    </a>
                  ))}
                </div>
                </EditInPlace>
              </div>
            )}
              {/* The crew. Not a step of its own any more: staffing a course
                  is something you do at a point in the build, but reading it
                  is part of knowing who is on the course, which is what this
                  section is for. */}
              {showStaffing && (
                <div className={BETWEEN_BLOCKS}>
          {/* Who is running it. Assigning is the admin's call — an
              instructor is on the course, they don't decide who else is —
              so the crew reads for everyone and edits for one. */}
          <EditInPlace
            label="Edit staffing"
            title="Instructors"
            editor={
              showAsAdmin ? (
                <CourseStaffingEditor
                  instanceId={id}
                  courseType={inst.course_type as string | null}
                  courseCategory={inst.course_category as string | null}
                  customCategories={inst.custom_categories as string[] | null}
                  internal={Boolean(inst.internal)}
                  plan={crewPlanOf(inst)}
                  startsAt={inst.starts_at as string | null}
                  endsAt={inst.ends_at as string | null}
                  offDays={offDays ?? []}
                />
              ) : null
            }
          >
          {(instructors ?? []).length === 0 && showTasks && (
            <p className="text-xs text-zinc-600">Nobody staffed yet.</p>
          )}
          {(instructors ?? []).length > 0 && (
            <div>
              <div className="grid sm:grid-cols-2 gap-2">
                {[...(instructors ?? [])]
                  // Whoever is running the course reads first. A student
                  // scanning for who to ask should not have to.
                  .sort((x, y) =>
                    crewOrder(
                      { role: x.role, in_charge: x.in_charge, name: (x.instructors as unknown as { name?: string } | null)?.name },
                      { role: y.role, in_charge: y.in_charge, name: (y.instructors as unknown as { name?: string } | null)?.name }
                    )
                  )
                  .map((a, i) => {
                  const p = a.instructors as unknown as {
                    name: string; slug: string | null; active: boolean | null; email: string | null
                    show_phone: boolean | null
                    show_email: boolean | null
                    avatar: string | null; avatar_position: string | null; avatar_scale: number | null
                    profiles: { phone: string | null } | { phone: string | null }[] | null
                  } | null
                  const pProfile = Array.isArray(p?.profiles) ? p?.profiles[0] : p?.profiles
                  return (
                    <InstructorCard
                      key={i}
                      name={p?.name ?? 'Instructor'}
                      role={a.role}
                      inCharge={a.in_charge}
                      showRank={showTasks}
                      // /team/[slug] only serves active instructors — anyone else
                      // would land on a 404, so they stay unlinked.
                      slug={p?.active ? p.slug : null}
                      avatar={p?.avatar}
                      avatarPosition={p?.avatar_position}
                      avatarScale={p?.avatar_scale}
                      email={studentEmail(p?.email, p?.show_email)}
                      phone={p?.show_phone ? pProfile?.phone : null}
                    />
                  )
                })}
              </div>
            </div>
          )}
          </EditInPlace>
                </div>
              )}
              {/* Who a meeting is for, when it is not for everyone. Only then:
                  beside "all staff see it" a list of names would be a second
                  answer to a question already answered. */}
              {showAsAdmin && session && !inst.all_staff && (
                <div className={BETWEEN_BLOCKS}>
                  <SubHead title="Invited" />
                  <MeetingInviteSection instanceId={id} />
                </div>
              )}
              {/* Who is on it. Enrolment does come late in the build, but a
                  roster is not a place you go — it is one of the facts this
                  section exists to hold. */}
              {hasRoster && (
                <div className={BETWEEN_BLOCKS}>
          {hasRoster && (
            <EditInPlace
              label="Edit students"
              title="Students"
              note={
                inst.max_students
                  ? `${enrolledCount} of ${inst.max_students} places taken`
                  : `${enrolledCount} enrolled`
              }
              editor={
                showAsAdmin ? (
                  <CourseStudentsEditor
                    instanceId={id}
                    maxStudents={(inst.max_students as number | null) ?? null}
                    inviteToken={(inst.invite_token as string | null) ?? null}
                    inviteExpiresAt={(inst.invite_expires_at as string | null) ?? null}
                  />
                ) : null
              }
            >
            <div>
              {roster.length > 0 ? (
                <div className="grid sm:grid-cols-2 gap-2">
                  {roster.map((student) => (
                    <StudentCard
                      key={student.id}
                      name={student.name}
                      email={student.email}
                      phone={student.phone}
                      enrolledAt={student.enrolledAt}
                      href={`/portal/${id}/people/${student.id}`}
                      duplicate={isDuplicate(student.name)}
                      behind={isBehind(student.id)}
                      waiver={
                        waiverOnCourse
                          ? {
                              signed: latestSig.has(student.id),
                              unverified: latestSig.get(student.id)?.identity === 'unverified',
                              signatureId: latestSig.get(student.id)?.id ?? null,
                              signedAt: latestSig.get(student.id)?.signed_at ?? null,
                              signerName: (() => {
                                const sig = latestSig.get(student.id)
                                if (!sig || sig.signer_role !== 'guardian') return null
                                return [sig.guardian_first_name, sig.guardian_last_name]
                                  .filter(Boolean).join(' ') || 'a guardian'
                              })(),
                              instanceId: id,
                            }
                          : undefined
                      }
                    />
                  ))}
                </div>
              ) : (
                <p className="text-sm text-zinc-500">
                  Nobody has enrolled yet. Students join through the invite link
                  {showAsAdmin
                    ? ' under Edit students above.'
                    : showTasks
                      ? ' below.'
                      : ', which the office sends to the client contact.'}
                </p>
              )}

              {/* The same invite link the admin editor holds, for instructors
                  who don't get that editor. Someone turns up at the meeting
                  point who never signed up, and there is no admin standing
                  there to send them a link — so the code is on the page the
                  instructor already has open. Admins reach it one layer in,
                  under Edit students, where the rest of the roster lives. */}
              {showTasks && !showAsAdmin && (
                <div className="mt-4">
                  <StudentInviteSection
                    instanceId={id}
                    inviteToken={(inst.invite_token as string | null) ?? null}
                    inviteExpiresAt={(inst.invite_expires_at as string | null) ?? null}
                  />
                </div>
              )}

            </div>
            </EditInPlace>
          )}
                </div>
              )}
              {/* The waiver, for the person who has to sign it. Not a section
                  of its own: a waiver is a fact about a person, and every
                  student card in the roster above already carries theirs. What
                  is left is the reader's own copy and the admin's choice of
                  template, which belong beside the people they are about. */}
              {showWaiver && (
                <div className={BETWEEN_BLOCKS}>
                  <SubHead
                    title="Waiver"
                    note={waiver ? (waiver.signed ? 'Signed' : `Read and sign before the ${noun} starts`) : undefined}
                  />
                  {/* Spaced by the parent rather than by each child. A margin
                      on every one of them is also a margin under the last one,
                      which lands on top of the gap the next block already
                      brings and reads as a hole. */}
                  <div className="space-y-5">
            {showAsAdmin && (
              <div>
                <CourseWaiverSection
                  instanceId={id}
                  templates={waiverTemplates}
                  selectedId={(inst.waiver_template_id as string | null) ?? null}
                  signedCount={signedCount}
                  enrolledCount={enrolledCount}
                />
              </div>
            )}
            {/* Both of these are the waiver seen from the other end: the code
                somebody signs from without an account, and the signatures it
                produced that no name could be matched to. They were at the
                foot of the roster, which is where the waiver state used to be
                read — with the waiver itself one block below, that made three
                separated things about one topic. */}
            {showTasks && unmatchedWaivers.length > 0 && (
              <div>
                <UnmatchedWaivers instanceId={id} unmatched={unmatchedWaivers} />
              </div>
            )}
            {showTasks && (
              <div>
                <WaiverQrPanel
                  instanceId={id}
                  qr={waiverQr}
                  hasWaiver={Boolean(inst.waiver_template_id)}
                />
              </div>
            )}
            {waiver && (
              <WaiverPanel
                instanceId={id}
                body={waiver.version.body}
                templateName={waiver.version.templateName}
                prefill={waiver.prefill}
                signed={waiver.signed}
              />
            )}
                  </div>
                </div>
              )}
              <RentalSizesSection
                instanceId={id}
                userId={userId}
                asks={Boolean(inst.asks_rental_sizes)}
                showTasks={showTasks}
                staffCanEdit={staffCanEdit}
                courseType={inst.course_type as string}
                customTitle={(inst.custom_title as string | null) ?? null}
              />
              {/* Deleting a course is the last thing you would ever do to
                  one, and it is build work: nobody deletes a course from a
                  trailhead. So it lives at the bottom of the section that
                  holds what the course is, and only while you are building.
                  The button says what it does, and the confirm step it opens
                  spells out the cost with real counts — a label and a warning
                  beside it were the same sentence twice. */}
              {showAsAdmin && (
                <BuildOnly>
                  <div className="mt-16 pt-8 border-t border-zinc-800 flex items-center justify-end gap-4">
                    <DeleteInstanceButton
                      instanceId={id}
                      displayName={courseDisplayName(inst.course_type, inst.custom_title)}
                      enrollmentCount={enrolledCount}
                      expenseCount={expenseCount ?? 0}
                    />
                  </div>
                </BuildOnly>
              )}
            </div>
          </Section>
          </NavPanel>
        )}



        {/* Updates — posted by the team, emailed to everyone on the course,
            and kept here so the course page stays the record of what was
            said. */}
        {hasUpdates && (
          <NavPanel id="updates">
          <Section
            id="updates"
          >
            {/* The course-level meeting block used to lead this section, and
                stepped aside once a schedule day carried its own morning. Both
                are gone: where we meet is part of the day's plan, so it lives
                on the day, and Updates is updates. A course with no schedule
                has nowhere to say it — which is the point, because a course
                with no schedule is not ready to run. */}
            <SubHead title="Updates" />
            <CourseUpdates
              instanceId={id}
              updates={courseUpdates.map((u) => ({ ...u, isNew: isNew(u) }))}
              canPost={canPostUpdates}
              notifyCounts={notifyCounts}
            />
            {hasAlbum && (
            // Named, so a link can land on it: the library's Photos & video
            // card opens an album here rather than at the top of the course.
            <div id="album" className={`${BETWEEN_BLOCKS} scroll-mt-28`}>
              {/* No blurb. Who can do what is already on the screen: the add
                  button is there for everyone on the course, and the remove
                  mark only appears for the people who have it. */}
              <h3 className="text-sm font-semibold text-zinc-200 mb-2">Album</h3>
              <Suspense fallback={<p className="text-sm text-zinc-500">Loading album…</p>}>
                <CourseAlbumSection
                  instanceId={id}
                  canManage={showTasks}
                  album={
                    albumRow?.drive_folder_id
                      ? {
                          linkId: albumRow.id,
                          url: albumRow.url,
                          audience: albumRow.audience,
                          folderId: albumRow.drive_folder_id,
                        }
                      : null
                  }
                  linked={linkedAlbums}
                />
              </Suspense>
            </div>
            )}
            {showTasks && (
              <div className={BETWEEN_BLOCKS}>
                <SubHead title="Emails" />
                <CourseMessages
                  instanceId={id}
                  messages={courseMessages}
                  studentCount={enrolledCount}
                  instructorCount={crewCount}
                />
              </div>
            )}
          </Section>
          </NavPanel>
        )}


        {/* Prep — pre-course material: what to bring, and what we cover.
            Two things you deal with away from the canyon, which is what makes
            them one section rather than two doors. */}
        {(showGear || hasCurriculum) && (
          <NavPanel id="prep">
          <Section id="prep" blurb="Pre-course material">
            {/* Folded, and first. Nineteen rows you read once while packing
                and never again: open by default it buries everything under it,
                gone altogether it is the thing people ask for. A native
                <details> because the fold needs no state anyone else can see. */}
            {showGear && (
              // Its name sat inside a bordered card while the curriculum's sat
              // above one as a heading, so the two halves of this section read
              // as different kinds of thing. Same heading row for both now,
              // with the caret the only difference — which is the one real
              // difference between them.
              <GearFold
                instanceId={id}
                record={showTasks}
                listIds={gearVisible.map((g) => g.id)}
                className={`group/gear ${FOLD_PANEL}`}
                // Nothing but the head. A link or a button in here is pressed
                // *and* folds the thing it is in, because a summary swallows
                // the click on its way past — so the PDF and the edit control
                // wait inside, where the list they act on is.
                summary={
                  <FoldHead
                    open="gear"
                    title="Gear list"
                    total={gearVisible.length === 0
                      ? 'nothing yet'
                      : `${gearVisible.reduce((n, g) => n + g.gear_list_entries.length, 0)} items`}
                    parts={gearIndex}
                  />
                }
              >
                <div className="px-3 pb-3">
            {/* No "Edit gear list" gate for the people who can edit it.
                It put the whole list behind a mode: press the button, get a
                different-looking list, press × to get the first one back. The
                rows have carried their own controls since the columns went in
                — the note, the rule, the models and the bin are all on the row
                you are pointing at — so the mode had nothing left to switch
                into. An admin gets the list that can be changed; everyone else
                gets the one that can be read.

                The trade is real and worth naming: a live list is one a thumb
                can nudge. Every field here saves on blur, so scrolling past on
                a phone can land in a quantity box. The row's bin waits for a
                pointer for that reason, and the fields that would silently
                change a number are the ones that ask twice.

                This was admin-only, on the reasoning that assembling a gear
                list is not something an instructor was ever meant to deal with.
                In practice the person who knows what this delivery is carrying
                is the one running it, and every request to change a row came
                through an admin who then had to go and find the list. So it is
                staff's, like the curriculum beside it — with one line held
                back. What an instructor builds here is *this course's* list:
                the catalog every course draws on, the templates on the shelf,
                and deleting a list outright stay ours, and the controls for
                them are simply not drawn rather than refusing on click. */}
            {showTasks ? (
              <CourseGear
                instanceId={id}
                viewerId={viewer.userId}
                courseType={inst.course_type as string | null}
                courseDisciplines={courseDisciplines as string[]}
                students={(inst.max_students as number | null) ?? null}
                lists={(gearListRows ?? []) as unknown as React.ComponentProps<typeof CourseGear>['lists']}
                templates={gearTemplateOptions}
                catalog={(gearCatalogRows ?? []) as unknown as React.ComponentProps<typeof CourseGear>['catalog']}
                reviews={reviews}
                ownsCatalog={showAsAdmin}
              />
            ) : (
              <>
            {/* Inside the read view, so it is not on screen beside the
                editor's own print control — two buttons a thumb apart, one
                saying PDF and the other Printable PDF, printing two different
                documents and neither saying which. Named for what comes out
                instead: this is the sheet one person packs from. */}
            {gearVisible.map((gl, gi) => {
              // The number this list's quantities are worked out against: its
              // own if it carries one, the course's otherwise. The editor,
              // this page and the printed sheet all have to ask the same
              // question or the three disagree about how much to bring.
              const packFor = gl.students ?? (inst.max_students as number | null) ?? null
              return (
              <div key={gl.id} className={gi > 0 ? 'mt-6 pt-5 border-t border-zinc-800' : ''}>
                {/* One header row for the list: what it is, who it is for, and
                    the one thing you do with a finished one. */}
                <div className="flex items-center gap-2 flex-wrap mb-2">
                  <h4 className="text-sm font-semibold text-zinc-200">{gl.name}</h4>
                  <ForPill audience={gl.audience as 'student' | 'instructor'} />
                  <span className="text-[11px] text-zinc-600">
                    {gl.gear_list_entries.length} item{gl.gear_list_entries.length === 1 ? '' : 's'}
                  </span>
                  {/* Whether anyone but its author has read it, and the way
                      to say so. Signing off is an instructor's act — the point
                      is a reader who did not write the list. */}
                  {showTasks && (
                    <>
                      <GearReviewStatus
                        state={{
                          requestedAt: gl.review_requested_at,
                          reviewedAt: gl.reviewed_at,
                          note: gl.review_note,
                          updatedAt: gl.updated_at,
                          ...reviews[gl.id],
                        }}
                      />
                      <span className="ml-auto flex items-center gap-1">
                        <GearReview
                          instanceId={id}
                          listId={gl.id}
                          canAsk={showAsAdmin}
                          canSignOff
                          state={{
                            requestedAt: gl.review_requested_at,
                            reviewedAt: gl.reviewed_at,
                            note: gl.review_note,
                            updatedAt: gl.updated_at,
                            ...reviews[gl.id],
                          }}
                        />
                      </span>
                    </>
                  )}
                  <PdfLink href={`/api/gear-lists/${gl.id}/pdf`} label="Print" className={showTasks ? '' : 'ml-auto'} />
                </div>
                {gl.intro && <p className="text-sm text-zinc-400 mb-3 max-w-prose whitespace-pre-line">{gl.intro}</p>}
                {(['personal', 'group'] as const).map((gt) => {
              const rows = gl.gear_list_entries
                .filter((e) => e.group_type === gt)
                .sort((a, b) => a.sort_order - b.sort_order)
              if (rows.length === 0) return null
              // The list's own headings, which are editorial and say what this
              // course wants ("Bring this as well"). Most gear sits under none
              // of them and prints as a plain list — the catalog's taxonomy is
              // how staff find an item, and was never a heading for students.
              const byCat = new Map<string | null, typeof rows>()
              for (const r of rows) {
                const c = r.section ?? null
                byCat.set(c, [...(byCat.get(c) ?? []), r])
              }
              return (
                <div key={gt} className="mb-5 last:mb-0">
                  {/* The same two columns the editor and the printed sheet
                      use, named the same way and in the same order. Three
                      renderings of one list that label their numbers
                      differently is how the wrong amount of gear gets loaded.
                      Staff only: a student's list has one number at most and
                      nothing to head. */}
                  {kitSides(gl.gear_list_entries).length > 1 && (
                    <div className="flex items-baseline gap-2 mb-2 flex-wrap">
                      <h4 className="text-sm font-semibold text-zinc-200">{KIT_LABEL[gt]}</h4>
                      <span className="text-[11px] text-zinc-600">
                        {rows.length} item{rows.length === 1 ? '' : 's'}
                      </span>
                    </div>
                  )}
                  <div className="rounded-lg border border-zinc-800 overflow-hidden">
                  {showTasks && (
                    <div className="flex items-baseline gap-2 pl-3 pr-4 py-1.5 bg-zinc-900/70 border-b border-zinc-800">
                      <span className="text-[10px] uppercase tracking-widest text-zinc-600">Item</span>
                      <span className="ml-auto shrink-0 w-24 text-right text-[10px] uppercase tracking-widest text-zinc-600">
                        Rule
                      </span>
                      <span className="shrink-0 w-16 text-right text-[10px] uppercase tracking-widest text-teal-300/90">
                        {packFor ? `for ${packFor}` : 'rule only'}
                      </span>
                    </div>
                  )}
                  {[...byCat.entries()].map(([cat, items]) => (
                    <div key={cat ?? '—'} className="mb-2 last:mb-0">
                      {cat && (
                        <p className="px-3 pt-2 pb-1 text-[10px] font-medium uppercase tracking-widest text-zinc-500">{cat}</p>
                      )}
                      <ul className="divide-y divide-zinc-800/60">
                        {placeSets(items).map((p) =>
                          p.kind === 'item' ? (
                            <GearLine key={p.row.id} e={p.row} students={packFor} staff={showTasks} />
                          ) : (
                            /* A set is drawn as a set: boxed off, with the
                               claim written above it, because "bring one of
                               these" is the whole point and a student skimming
                               a list of bullets will read every line as
                               required. One alternative is a line of things
                               that go together — "rope and rope bag" — and two
                               or more is a choice between such lines. */
                            <li key={p.rows[0].id} className="px-3 py-2">
                              <div className="rounded border border-pr-red/40 bg-pr-red/[0.04] px-2.5 py-2">
                                <p className="text-[11px] uppercase tracking-wide text-pr-red mb-1.5">
                                  {isChoice(p) ? 'Bring one of' : 'Bring both'}
                                </p>
                                <div className="space-y-1.5">
                                  {p.alternatives.map((o, i) => (
                                    <div key={o.rows[0].id} className="flex items-start gap-2">
                                      {isChoice(p) && (
                                        /* Preference is in the order — the one
                                           written first is what we recommend —
                                           and a fallback says so outright, in
                                           dimmer type, so "acceptable if you
                                           haven't got one" doesn't read as an
                                           equal choice. */
                                        <span className={`shrink-0 w-24 pt-2 text-[10px] uppercase tracking-widest ${
                                          i === 0 ? 'text-zinc-500' : o.ifNeeded ? 'text-zinc-600' : 'text-zinc-500'
                                        }`}>
                                          {i === 0 ? 'Either' : o.ifNeeded ? 'Or, if needed' : 'Or'}
                                        </span>
                                      )}
                                      {/* The parts of one alternative go
                                          together or not at all — the wetsuit
                                          and the rain jacket, the rope and the
                                          bag — so they sit beside each other
                                          with the word that binds them in the
                                          space they share. */}
                                      <ul className={`min-w-0 flex-1 flex flex-wrap items-stretch gap-2 ${
                                        o.ifNeeded ? 'opacity-75' : ''
                                      }`}>
                                        {o.rows.map((e, ri) => (
                                          <React.Fragment key={e.id}>
                                            {ri > 0 && (
                                              <span className="self-center shrink-0 text-[10px] uppercase tracking-widest text-zinc-500">
                                                and
                                              </span>
                                            )}
                                            <GearLine e={e} students={packFor} staff={showTasks} card />
                                          </React.Fragment>
                                        ))}
                                      </ul>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            </li>
                          )
                        )}
                      </ul>
                    </div>
                  ))}
                  </div>
                </div>
              )
                })}
              </div>
              )
            })}
              </>
            )}

            {/* What we ask the client to supply, off the back of that list.
                Admin-only for the same reason the list is. */}
            {showAsAdmin && (
              <div className={BETWEEN_BLOCKS}>
                <GearOrderPanel
                  instanceId={id}
                  orders={gearOrders}
                  adminCcOptions={adminCcOptions}
                  lists={gearAll.map((l) => ({ id: l.id, name: l.name, audience: l.audience }))}
                />
              </div>
            )}
                </div>
              </GearFold>
            )}
            {/* The modules, each its own named group rather than a
                page-length run of link rows. */}
            {/* The same fold as the gear list, defaulting the other way. Which
                way each opens is a fact about the thing rather than a
                preference: a gear list is read once while packing and then
                answered from memory, and the curriculum is what people come
                back for. So the section opens as a named gear list you can
                pull down and the material already in front of you. */}
            {hasCurriculum && (
              <details open className={showGear ? `group/curric ${FOLD_PANEL} mt-3` : `group/curric ${FOLD_PANEL}`}>
                <FoldHead
                  open="curric"
                  title="Curriculum"
                  total={orderedModules.length === 0
                    ? 'nothing yet'
                    : `${orderedModules.length} section${orderedModules.length === 1 ? '' : 's'}` +
                      (curriculumItemCount > 0 ? ` · ${curriculumItemCount} items` : '')}
                  parts={curriculumIndex}
                />
            {/* Sections and the items in them, assigned on the course. The
                editor is a server component — it is server actions bound to
                rows all the way down — so it is built here and handed over
                rather than imported into the client. */}
            <div className="px-3 pb-3">
            <EditInPlace
              label="Edit curriculum"
              // Staff get this fold on a course that has no curriculum at all,
              // because this is where the first section gets added. Empty, it
              // drew a heading and then nothing — which is most of why opening
              // Prep on a new course felt like opening an empty room.
              empty={orderedModules.length === 0
                ? 'No curriculum yet. Sections and the material under them — what students work through before the course, and what instructors need on the day.'
                : undefined}
              emptyLabel="Add the first section"
              editor={
                showTasks ? (
                  <CourseCurriculumEditor
                    instanceId={id}
                    modules={orderedModules as unknown as CurriculumModule[]}
                    templates={curriculumTemplates}
                    courseDisciplines={courseDisciplines}
                    knownSectionNames={knownSectionNames}
                    canFileToLibrary={showAsAdmin}
                  />
                ) : null
              }
            >
            {/* The modules hang off the curriculum rather than sitting level
                with it. They were drawn at the same size and weight as the
                block that holds them, so nine module names and the word above
                them read as one flat list of ten headings.

                Each folds. Twenty-six cards across nine modules is a scroll
                either way; open they are what they always were, and closed the
                nine names are an index you can take in at once. */}
            <div className="space-y-1">
              {orderedModules.map(mod => {
                const items = (mod.course_items ?? []).slice().sort((a, b) => a.order - b.order)
                return (
                  <details key={mod.id} open className="group/mod">
                    <summary className="cursor-pointer list-none flex items-baseline gap-2 py-1.5">
                      <span aria-hidden className="shrink-0 text-[10px] text-zinc-600 transition-transform group-open/mod:rotate-90">▸</span>
                      <h3 className="text-[13px] font-medium text-zinc-300">{mod.title}</h3>
                      {/* The same question the fold above answers, asked of
                          one section: closed, a module name alone says nothing
                          about whether there is anything under it. Counted
                          through `curriculumItemUrl` so it agrees with both
                          the rows below and the index up top. */}
                      {(() => {
                        const n = items.filter((it) => curriculumItemUrl(it, showTasks)).length
                        return (
                          <span className="shrink-0 text-[11px] text-zinc-600 tabular-nums">
                            {n === 0 ? 'empty' : n}
                          </span>
                        )
                      })()}
                      {(showAsAdmin || showAsInstructor) && mod.audience !== 'both' && (
                        <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded border ${
                          mod.audience === 'instructor'
                            ? 'border-teal-800 text-teal-400'
                            : 'border-blue-800 text-blue-400'
                        }`}>
                          {mod.audience}s only
                        </span>
                      )}
                    </summary>
                    <div className="space-y-1 pb-3">
                      {items.map(item => {
                        // Library rows carry their own title/link, and an item can
                        // be held back to instructors inside a shared section.
                        const libRaw = item.library_items as unknown
                        const lib = (Array.isArray(libRaw) ? libRaw[0] : libRaw) as
                          { id: string; title: string; url: string | null; audience: string; kind?: string | null; drive_file_id?: string | null } | null
                        const title = lib?.title ?? item.title
                        // Audience and link both settled in one place, shared
                        // with the count on the fold above.
                        const url = curriculumItemUrl(item, showTasks)
                        if (!url) return null
                        return (
                          <a
                            key={item.id}
                            href={url}
                            target="_blank"
                            rel="noreferrer"
                            className="flex items-start gap-3 px-4 py-3 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 rounded-lg transition-colors group"
                          >
                            {/* What it is, read off the link. `item.type` was
                                meant to say, and is null on every row that has
                                ever existed, so these three icons shipped and
                                never rendered anything but the last one. */}
                            {ITEM_ICON[materialKind({ url: lib?.url ?? item.url, drive_file_id: lib?.drive_file_id, kind: lib?.kind })]}
                            <div className="min-w-0">
                              <div className="text-sm font-medium group-hover:text-pr-red-light transition-colors">{title}</div>
                              {item.description && <div className="text-xs text-zinc-500 mt-0.5">{item.description}</div>}
                            </div>
                            <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="ml-auto shrink-0 text-zinc-600 group-hover:text-zinc-400 mt-0.5 transition-colors">
                              <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14 21 3"/>
                            </svg>
                          </a>
                        )
                      })}
                    </div>
                  </details>
                )
              })}
            </div>
            </EditInPlace>
            </div>
              </details>
            )}
          </Section>
          </NavPanel>
        )}

        {/* Course tasks, and the team's own notes on the course — the one
            block on the page that is theirs end to end. */}
        {/* Running order */}
        {showSchedule && (
          <NavPanel id="schedule">
          <Section
            id="schedule"
            title={jobNotCourse ? 'Site' : undefined}
            action={sched && !jobNotCourse ? <PdfLink href={`/api/schedules/${sched.id}/pdf`} /> : undefined}
          >
            {/* The map is the one piece of reference you open standing
                somewhere, so it sits above the days and costs a chip of
                height. Everything else you look up rather than scan, and waits
                at the bottom. */}
            {/* Maps are reference for the place, which is what this whole
                section is — the same question the med plan answers. They sat
                beside the location, which read better but left their edit
                control floating under the WHERE card attached to nothing.

                Promoting one into the library stays admin-only inside the
                component's own actions. */}
            <EditInPlace
              label="Edit venue material"
              title="Venue"
              editor={
                showTasks ? (
                  <>
                    <CourseMapsSection instanceId={id} maps={editableMaps} placeLabel={coursePlace} />
                    {/* The same editor Reference uses, scoped to what the
                        library has filed under a place. Adding venue material
                        belongs where venue material is read. */}
                    <CourseResourcesSection
                      scope="venue"
                      instanceId={id}
                      resources={venueResources}
                      placeLabel={coursePlace}
                      placeValue={coursePlaceValue}
                    />
                  </>
                ) : null
              }
            >
            {maps.length === 0 && showTasks && (
              <p className="text-xs text-zinc-600">No maps yet.</p>
            )}
            {/* Grouped the way the venue itself is, and in the same rows
                Reference uses. One flat list in a second style read as a
                different kind of thing, which it is not — it is the same
                library rows, filed somewhere else. */}
            {([
              // One block: the med plan and the evac plan answer one
              // question and are often one document.
              ['MEDEVAC', ['medevac']],
              ['Permits', ['permit']],
              ['Beta', ['route']],
              ['Other', ['', 'reference', 'manual', 'tech_note', 'standard', 'study', 'form', 'presentation', 'outline', 'skill_sheet', 'video', 'media', 'map']],
            ] as const).map(([heading, kinds]) => {
              const rows = venueRead.filter((r) => (kinds as readonly string[]).includes(r.rawKind ?? ''))
              if (rows.length === 0) return null
              return (
                <div key={heading} className="mt-3">
                  <p className="text-[10px] uppercase tracking-wide text-zinc-600 mb-1.5">{heading}</p>
                  <ul className="space-y-1.5">
                    {rows.map((r) => (
                      <li key={r.id}>
                        <a
                          href={r.url!}
                          target="_blank"
                          rel="noreferrer"
                          className="flex items-center gap-2.5 px-3 py-2.5 rounded-lg border border-zinc-800 bg-zinc-900 hover:border-zinc-600 transition-colors group"
                        >
                          <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-zinc-400">
                            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M16 13H8M16 17H8" />
                          </svg>
                          <span className="text-sm text-zinc-200 group-hover:text-white transition-colors min-w-0 truncate">
                            {r.label}
                          </span>
                          {r.place && (
                            <span
                              title={`Filed to the ${LEVEL_WORD[r.placeLevel ?? 'region']}, so it reaches every course under it`}
                              className="text-[10px] px-1.5 py-0.5 rounded bg-blue-900/40 text-blue-300 shrink-0"
                            >
                              {r.place}
                              <span className="text-blue-300/50"> · {LEVEL_WORD[r.placeLevel ?? 'region']}</span>
                            </span>
                          )}
                          {showTasks && r.internal && (
                            <AudiencePills audience="internal" className="ml-auto shrink-0" />
                          )}
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              )
            })}
            {/* Said on the page you read, not only on the form you open to
                change it. Every course has a med plan, and one that is
                missing is noticed either here or on the morning somebody
                needs it. */}
            {showTasks && !jobNotCourse
              && !venueRead.some((r) => r.rawKind === 'medevac') && (
              <p className="mt-3 text-xs text-amber-300/90">No MEDEVAC plan on this {noun}.</p>
            )}
            {/* Headed like every other group here. Unlabelled, the chips read
                as whatever block happened to be above them — which was Plans,
                so the map looked like one. */}
            {maps.length > 0 && (
              <p className="text-[10px] uppercase tracking-wide text-zinc-600 mb-1.5 mt-3">Maps</p>
            )}
            {maps.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                {maps.map((m) => (
                  // One chip per link, kept closer to each other than to the next
                  // map — a single pill cut in half read as one link that had
                  // been broken, and nothing about it said the halves went
                  // different places.
                  //
                  // Every chip says the same four things: it is a map, which
                  // map, whose it is, and whether it can be edited. Only the
                  // first used to carry the icon and the name, so the second
                  // read as "Read-only · students" — a chip that named neither
                  // the place it went nor what it was.
                  <span key={m.id} className="inline-flex items-center gap-1.5">
                    {m.links.map((l) => {
                      const c = l.audience === 'students' ? CHIP.maps : CHIP.instructors
                      return (
                        <a
                          key={`${l.access}-${l.audience}`}
                          href={l.url}
                          target="_blank"
                          rel="noreferrer"
                          title={`${m.label} — ${l.access === 'edit' ? 'editable' : 'read-only'}, for ${l.audience}`}
                          className={`inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full border no-underline transition-colors ${c.chip} ${c.hover}`}
                        >
                          <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
                            <path d="M9 20l-5.447-2.724A1 1 0 0 1 3 16.382V5.618a1 1 0 0 1 1.447-.894L9 7m0 13l6-3m-6 3V7m6 10l4.553 2.276A1 1 0 0 0 21 18.382V7.618a1 1 0 0 0-.553-.894L15 4m0 13V4m0 0L9 7" />
                          </svg>
                          {m.label}
                          {/* Whose it is only matters where more than one
                              audience is on screen. A student is handed their
                              own links and nobody else's, so naming the
                              audience would tell them something they cannot
                              act on — but whether they may edit it, they can. */}
                          <span className={c.tail}>
                            {showTasks ? ` · ${l.audience}` : ''} · {l.access === 'edit' ? 'editable' : 'read-only'}
                          </span>
                        </a>
                      )
                    })}
                  </span>
                ))}
              </div>
            )}
            </EditInPlace>

            {/* The running order, and the rule above it. A job has no days to
                plan: what it needs from this section is the map and the gate,
                which are above. An empty rule with a "start a schedule"
                button under it would be this page asking for a page of one
                line. */}
            <div className={jobNotCourse ? '' : BETWEEN_BLOCKS}>
            {jobNotCourse ? null : !hasSchedule ? (
              <CreateSchedule
                instanceId={id}
                courseType={inst.course_type as string | null}
                courseDays={blocks.reduce((n, b) => n + Math.round(
                  (Date.parse(b.ends_at) - Date.parse(b.starts_at)) / 86_400_000
                ) + 1, 0)}
                templates={scheduleShelf}
              />
            ) : (
            <>
            {/* What the course is, before the days it happens on. Editable
                here because this is where it is read — and because an empty
                overview is invisible, so a way in that lives on another screen
                is a way in nobody finds. */}
            {/* The days' own heading, and the row the schedule's two controls
                sit on. It says Schedule rather than Overview because that is
                what it heads — the days below it — and because the maps above
                and the reference below are titled, so an untitled block
                between them reads as part of whichever it is nearer.

                Most courses never write an overview, so the button says which
                it is and the heading does not change either way: a block that
                announced "no overview yet" was telling everyone about the one
                thing nobody had asked for. */}
            <EditInPlace
              label={hasOverview ? 'Edit overview' : 'Add an overview'}
              title="Schedule"
              // Both of these belong to the schedule rather than to any day of
              // it, so they share its one row. Deleting sits at the left of it
              // and editing at the right, which is as far apart as a row gets.
              badge={hasSchedule && canEditSchedule ? (
                <CreateSchedule
                  instanceId={id}
                  courseType={inst.course_type as string | null}
                  courseDays={0}
                  templates={[]}
                  existingScheduleId={sched.id}
                />
              ) : undefined}
              editor={
                canEditSchedule ? (
                  <ScheduleOverviewFields
                    scheduleId={sched.id}
                    overview={sched.overview}
                    objectives={sched.objectives ?? []}
                  />
                ) : null
              }
            >
              {sched.overview && <p className="text-sm text-zinc-400 mb-3 max-w-prose whitespace-pre-line">{sched.overview}</p>}
              {sched.objectives.length > 0 && (
                <div className="mb-4">
                  <SubHead title="Objectives" />
                  <ol className="space-y-1 text-sm text-zinc-300 list-decimal pl-5">
                    {sched.objectives.map((o, i) => <li key={i}>{o}</li>)}
                  </ol>
                </div>
              )}
            </EditInPlace>
            {/* Laid out in the server's order and placed by the client's, so a
                day moved with its arrows moves at the press and is saved once
                the presses stop. */}
            <DayOrder
              scheduleId={sched.id}
              ids={schedDays.map((d) => d.id)}
              dates={dayDates.map((d) => (d ? fmtDay(d) : null))}
              dayZero={sched.day_zero}
              className="gap-3"
            >
              {schedDays.map((d, di) => {
                const blocks = [...(d.schedule_blocks ?? [])].sort((a, b) => a.sort_order - b.sort_order)
                const topics = blocks.filter((b) => !b.parent_id)
                const editableDay = editableDays.get(d.id) ?? null
                const dayDate = dayDates[di]
                const dayPassed = meetingDayPassed(dayDate, null)
                return (
                  <DayFold
                    key={d.id}
                    dayId={d.id}
                    open={!dayPassed}
                    /* Days already behind us fold to a line, so a five-day
                       course reads as today plus what is still ahead. The cut
                       is local midnight — "is that day behind us" is a
                       question about the calendar, not the hour — and it is
                       the only date this schedule folds on: the morning and
                       the beta inside a day ride on this one rather than
                       keeping tests of their own.

                       A day with no date can't be behind anything, so a
                       schedule longer than its course stays open. */
                    summary={<>
                      <span
                        aria-hidden
                        className="text-zinc-600 shrink-0 text-[10px] transition-transform group-open/day:rotate-90"
                      >
                        ▸
                      </span>
                      {/* Which calendar day this one is, worked out from the
                          course's start and the off days painted on it — so a
                          rest day in the middle pushes everything after it
                          along, and nobody counts on their fingers.

                          It follows the name rather than leading it. Which day
                          of the course this is, is what someone is looking
                          for; the date is the context they check it against,
                          and a row that opened with the date pushed the name
                          it belongs to out to second place. And it is the
                          quietest thing in the row — smaller, dimmer, and in
                          caps — so the eye lands on the day and the place it
                          sits between, and reads the date only when it goes
                          looking for it.

                          Read off the position, never stored: the same day row
                          is what a template is made of, and a template day
                          belongs to no calendar. That is also why there is
                          nothing here to keep out of a saved template — there
                          is no field to copy.

                          A schedule longer than the course it is on runs out
                          of dates; those days simply show none. */}
                      <DayPosition id={d.id} index={di} title={d.title} date={dayDate ? fmtDay(dayDate) : null} />
                      {/* Folded, the place is the only other thing worth
                          carrying — it is what tells one past day from
                          another. */}
                      {(d.sites?.name ?? d.location) && (
                        <span className="text-sm text-zinc-300 truncate group-open/day:hidden">
                          {d.sites?.name ?? d.location}
                        </span>
                      )}
                    </>}
                      /* The morning, in the same block the course has always
                         used — the meetup, the words, the hour, links,
                         attachments, and save and notify as one press. It is
                         attached to this day rather than to the course, which
                         is the only thing that differs. Where nothing is typed
                         here it shows the meetup the site usually uses.

                         Passed as `above` rather than as a child, which is to
                         say: under the day's own button and outside the swap.
                         As a child it sat inside that button's read view, so
                         pressing Edit day swapped the morning away for the
                         curriculum editor — and the two buttons answered
                         questions that overlapped, with "Meeting point" naming
                         a picker in one and a paragraph in the other. The line
                         is drawn at gathering: where and when we meet is this
                         block, and everything about what we do once gathered —
                         the canyon, the beta, the objectives, the topics — is
                         Edit day. */
                      above={(() => {
                        const m = resolveDayMeeting(d, d.sites)
                        const date = dayDate
                        const own = Boolean(d.meeting_time || d.meeting_point || (d.meeting_links ?? []).length || (d.meeting_attachments ?? []).length)
                        // A meetup is a name, a pin and directions, and this
                        // asked only about the last two — so a day meeting at
                        // Emerald Canyon trailhead, which carries a name and
                        // coordinates and no prose, read as a morning nobody
                        // had set and folded itself away.
                        const empty = !own && !m.point && !m.placeName && !m.coords && !m.pointLinks.length
                        // Staff get the block on every day, because setting a
                        // morning is the only way to set one — the editor no
                        // longer carries those fields, so a day that renders
                        // nothing is a day whose morning can never be written.
                        // Folded, it is one quiet line saying "not set", which is
                        // a way in rather than an announcement. Students see only
                        // the mornings that exist.
                        if (empty && (!showTasks || !date)) return null
                        return (
                          <div className="flex gap-1.5 mt-2">
                            {/* The flag sits in the same gutter as the pin, the
                                rope and the page corner. Without it this block
                                started at the card's edge while everything under
                                it started a glyph's width in, so the morning's
                                own link and the canyon's stood at two different
                                indents and read as two unrelated things. */}
                            <svg
                              aria-hidden
                              xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24"
                              fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"
                              className="shrink-0 mt-[5px] text-zinc-600"
                            >
                              <path d="M5 21V4" />
                              <path d="M5 4h11l-2 3.5L16 11H5" />
                            </svg>
                            <div className="flex-1 min-w-0">
                            <MeetingDetails
                              instanceId={id}
                              dayId={d.id}
                              meetingDate={date}
                              meetingPoint={d.meeting_point}
                              meetingPointId={d.meeting_point_id}
                              meetsElsewhere={d.meets_elsewhere}
                              meetingCoords={d.meeting_coords}
                              // Only for staff: a student needs no list of every
                              // lot the company gathers in.
                              meetingPoints={showTasks ? schedMeetingPoints : []}
                              canFileToLibrary={showAsAdmin}
                              siteMeetup={d.sites?.meeting_points ?? null}
                              // Known here already — the tick that keeps a
                              // meetup is named after it, and asking the
                              // server again made the name arrive late.
                              siteName={d.sites?.name ?? null}
                              venueId={d.sites?.venue_id ?? (inst.venue_id as string | null) ?? null}
                              venueName={d.sites ? d.sites.venues?.name ?? null : (venueRow?.name as string | undefined) ?? null}
                              regionCode={d.sites?.venues?.region_code ?? (inst.region as string | null) ?? null}
                              editPlaceHref={showAsAdmin && d.site_id ? `/admin/sites#site-${d.site_id}` : null}
                              // What the morning reads as, worked out once by
                              // the same resolver the PDF uses.
                              resolved={{ name: m.placeName, point: m.point, from: m.pointFrom, coords: m.coords, note: m.note }}
                              meetingTime={d.meeting_time}
                              links={d.meeting_links ?? []}
                              // The meetup's driving pin, shown on every day
                              // that meets there. Only the meetup's — the
                              // canyon's own links have their row further down,
                              // beside the beta they belong to.
                              inheritedLinks={m.pointLinks}
                              files={(d.meeting_attachments ?? []).map((a) => ({
                                ...a,
                                url: daySignedByPath.get(a.path) ?? '#',
                              }))}
                              canEdit={staffCanEdit}
                              notifyCounts={notifyCounts}
                              announcedDates={showTasks ? ((inst.meeting_announced_dates as string[] | null) ?? []) : []}
                              // An empty day never opens itself: it is a way
                              // in, not an announcement that nobody knows where
                              // to go. Every day that has one shows it — a day
                              // behind us is already folded away whole.
                              folded={empty}
                            />
                            </div>
                          </div>
                        )
                      })()}
                      editor={
                        canEditSchedule && editableDay ? (
                          <ScheduleDayCard
                            day={editableDay}
                            sites={schedSites}
                            venueId={inst.venue_id}
                            region={inst.region}
                            location={inst.location}
                            order={{ isFirst: di === 0, isLast: di === schedDays.length - 1 }}
                          />
                        ) : null
                      }
                    >
                    {/* Place and notes were joined with a dot, which read as
                        one sentence — and on the canyon days the note is three
                        facts long, so the place vanished into it. The pin says
                        which half is the where. */}
                    {d.location && (
                      <p className="flex items-center gap-1.5 text-xs text-zinc-500 mt-0.5">
                        <svg
                          aria-hidden
                          xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24"
                          fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"
                          className="shrink-0 text-zinc-600"
                        >
                          <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
                          <circle cx="12" cy="10" r="3" />
                        </svg>
                        <Linkified text={d.location} />
                      </p>
                    )}
                    {/* The canyon, not the day. It's written once on the site
                        and shown live here, so a corrected rap count reaches
                        every course at once — which is also why it sits above
                        the day's own note rather than merged into it: one of
                        these is a standing fact about the place, the other is
                        what's true this morning. */}
                    {/* No beta written yet still leaves the name to say
                        which canyon this is. */}
                    {d.sites && !d.sites.beta && (
                      <p className="flex items-center gap-1.5 text-xs font-medium text-zinc-300 mt-2">
                        <svg
                          aria-hidden
                          xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24"
                          fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"
                          className="shrink-0 text-zinc-600"
                        >
                          <circle cx="6" cy="19" r="3" />
                          <circle cx="18" cy="5" r="3" />
                          <path d="M9 19h4a4 4 0 0 0 0-8h-2a4 4 0 0 1 0-8h4" />
                        </svg>
                        {d.sites.name}
                      </p>
                    )}
                    {d.sites?.beta && (
                      <div className="flex gap-1.5 mt-2">
                        <svg
                          aria-hidden
                          xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24"
                          fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"
                          className="shrink-0 mt-[5px] text-zinc-600"
                        >
                          <circle cx="6" cy="19" r="3" />
                          <circle cx="18" cy="5" r="3" />
                          <path d="M9 19h4a4 4 0 0 0 0-8h-2a4 4 0 0 1 0-8h4" />
                        </svg>
                        {/* Open on the same rhythm as the morning above it —
                            which is to say always, on any day still ahead. The
                            two are read together, where we are meeting and
                            what we are dropping into, so one of them standing
                            open while the other collapses makes a day look
                            half-answered.

                            Still a <details>: this is a server component, the
                            browser already knows how to open and close a
                            disclosure, and a reader who wants the beta out of
                            the way can put it away. */}
                        <details open className="group flex-1 min-w-0">
                          <summary className="cursor-pointer list-none flex items-center gap-2 text-xs text-zinc-500 hover:text-zinc-300 transition-colors">
                            <span aria-hidden className="text-zinc-600 shrink-0 inline-block transition-transform group-open:rotate-90">▸</span>
                            {/* The canyon by name — "Emerald Canyon (Lower)"
                                is the answer to "where are we", and "Route"
                                alone left that only in the editor. */}
                            <span className="font-medium text-zinc-300 shrink-0">{d.sites.name}</span>
                            {/* The scope line — "Upper Emerald only, to the
                                footbridge" — is what tells two canyons at one
                                place apart, so it is the half worth showing
                                while the rest is folded away. */}
                            <span className="truncate group-open:hidden">
                              {(d.sites.beta ?? '').split('\n').find((l) => l.trim()) ?? ''}
                            </span>
                          </summary>
                          <p className="text-xs text-zinc-400 max-w-prose whitespace-pre-line leading-relaxed mt-1.5"><Linkified text={d.sites.beta} /></p>
                          {/* The canyon's standing links — route page, gauge —
                              as opposed to anything pinned to one morning,
                              which sits in the meeting block above. */}
                          {(d.sites.links ?? []).length > 0 && (
                            <div className="mt-2">
                              <ChipRow links={d.sites.links ?? []} />
                            </div>
                          )}
                          {/* The venue's weather, and its state's. Inherited
                              rather than pinned onto the day: it is the same
                              forecast five mornings running, and a gauge that
                              moves should be fixed once rather than on every
                              course that ever went there. */}
                          {weatherFor(d.sites).length > 0 && (
                            <div className="mt-2">
                              <p className="text-[10px] uppercase tracking-wide text-zinc-600 mb-1">Weather</p>
                              <ChipRow links={weatherFor(d.sites)} />
                            </div>
                          )}
                        </details>
                      </div>
                    )}
                    {/* Under a pinned location, an unmarked grey line read as
                        more of the address. The page corner says this one is
                        someone's note about the day — usually something to
                        bring, and worth not skimming past.

                        On a canyon day it's route beta instead — approach,
                        raps, exit — and caption-sized grey type is the wrong
                        size to read that at a trailhead. So it takes the same
                        size and weight as the objectives, and keeps the line
                        breaks it was typed with: pressing Enter is the only
                        structure this field needs, and the paragraphs it makes
                        are what stop it reading as a wall. */}
                    {d.notes && (
                      <div className="flex gap-1.5 mt-2">
                        <svg
                          aria-hidden
                          xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24"
                          fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"
                          className="shrink-0 mt-[5px] text-zinc-600"
                        >
                          <path d="M15 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h9l5-5V5a2 2 0 0 0-2-2Z" />
                          <path d="M14 21v-3a2 2 0 0 1 2-2h3" />
                        </svg>
                        <p className="flex-1 min-w-0 text-xs text-zinc-400 whitespace-pre-line leading-relaxed">
                          <Linkified text={d.notes} />
                        </p>
                      </div>
                    )}
                    {/* What the day is for, before what it consists of — the
                        target sits in the same gutter as the pin and the book,
                        so a day reads as where, why, then what. */}
                    {(d.objectives ?? []).length > 0 && (
                      <div className="flex gap-1.5 mt-2.5">
                        <svg
                          aria-hidden
                          xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24"
                          fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"
                          className="shrink-0 mt-[5px] text-zinc-600"
                        >
                          <circle cx="12" cy="12" r="9" />
                          <circle cx="12" cy="12" r="4.5" />
                          <circle cx="12" cy="12" r="0.5" fill="currentColor" />
                        </svg>
                        <ul className="flex-1 min-w-0 space-y-1 text-xs text-zinc-400">
                          {(d.objectives ?? []).map((o, i) => <li key={i}>{o}</li>)}
                        </ul>
                      </div>
                    )}
                    {/* The pin says where; the open book says what's being
                        taught. One glyph for the whole list, in the same gutter
                        as the pin — one per topic would drown the dots that
                        carry the structure, and every topic is teaching
                        content anyway, so marking them all says nothing. */}
                    {topics.length > 0 && (
                      <div className="flex gap-1.5 mt-2.5">
                        <svg
                          aria-hidden
                          xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24"
                          fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"
                          className="shrink-0 mt-[5px] text-zinc-600"
                        >
                          <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
                          <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
                        </svg>
                        <ul className="flex-1 min-w-0 space-y-1.5">
                        {topics.map((t) => {
                          const kids = blocks.filter((b) => b.parent_id === t.id)
                          // A dot for topics and a dash for what sits under
                          // them. The previous treatment boxed the children,
                          // which made a lone sub-topic louder than its own
                          // parent — nesting wants children to recede.
                          return (
                            <li key={t.id} className="relative pl-4 text-sm text-zinc-300">
                              <span
                                aria-hidden
                                className="absolute left-0.5 top-[9px] w-1 h-1 rounded-full bg-zinc-600"
                              />
                              {t.time_label && <span className="text-zinc-500 mr-2">{t.time_label}</span>}
                              {t.title}
                              {/* A block can sit somewhere other than the day
                                  does — classroom in the morning, canyon after
                                  lunch. Same pin, smaller. */}
                              {t.location && (
                                <span className="inline-flex items-center gap-1 text-xs text-zinc-500 ml-2">
                                  <svg
                                    aria-hidden
                                    xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24"
                                    fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"
                                    className="shrink-0 text-zinc-600"
                                  >
                                    <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
                                    <circle cx="12" cy="10" r="3" />
                                  </svg>
                                  <Linkified text={t.location} />
                                </span>
                              )}
                              {kids.length > 0 && (
                                <ul className="mt-1 ml-4 space-y-0.5">
                                  {kids.map((k) => {
                                    // A third level, for the days where a
                                    // sub-topic is itself a list — the drills
                                    // inside a session. It recedes again the
                                    // same way the second one does, so depth
                                    // reads off the page without a legend.
                                    const detail = blocks.filter((g) => g.parent_id === k.id)
                                    return (
                                      <li key={k.id} className="relative pl-3.5 text-[13px] text-zinc-400">
                                        <span aria-hidden className="absolute left-0 top-[10px] w-1.5 h-px bg-zinc-700" />
                                        {k.title}
                                        {detail.length > 0 && (
                                          <ul className="mt-0.5 ml-3.5 space-y-0.5">
                                            {detail.map((g) => (
                                              <li key={g.id} className="relative pl-3 text-xs text-zinc-500">
                                                <span aria-hidden className="absolute left-0 top-[9px] w-1 h-px bg-zinc-800" />
                                                {g.title}
                                              </li>
                                            ))}
                                          </ul>
                                        )}
                                      </li>
                                    )
                                  })}
                                </ul>
                              )}
                            </li>
                          )
                        })}
                        </ul>
                      </div>
                    )}
                  </DayFold>
                )
              })}
            </DayOrder>
            {/* The one piece of the schedule's shape that stayed: a day the
                running order doesn't have yet belongs to no day, so there is
                nowhere else on this page to put it. */}
            {canEditSchedule && (
              <div className="mt-3 flex flex-wrap items-center gap-4">
                <AddScheduleDay scheduleId={sched.id} hasDayZero={sched.day_zero} />
                {showAsAdmin && (
                  <SaveToShelf
                    schedule={sched}
                    templates={scheduleShelf.map((t) => ({ id: t.id, name: t.name, days: t.count }))}
                    courseType={inst.course_type as string | null}
                  />
                )}
              </div>
            )}

            </>
            )}
            </div>

            <div className={BETWEEN_BLOCKS}>
            {/* Reference for this place, edited where it is read. Save-to-
                library stays admin-only inside the component's own actions —
                promoting a med plan reaches every course that pulls it. */}
            <EditInPlace
              label="Edit reference"
              title="Reference"
              editor={
                showTasks ? (
                  <CourseResourcesSection
                    instanceId={id}
                    resources={shelfResources}
                    placeLabel={coursePlace}
                  />
                ) : null
              }
            >
            {resources.length > 0 && (
              <ul className="space-y-1.5">
                {resources.map((r) => (
                  <li key={r.id}>
                    <a
                      href={r.url!}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center gap-2.5 px-3 py-2.5 rounded-lg border border-zinc-800 bg-zinc-900 hover:border-zinc-600 transition-colors group"
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-zinc-400">
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M16 13H8M16 17H8" />
                      </svg>
                      <span className="text-sm text-zinc-200 group-hover:text-white transition-colors min-w-0 truncate">
                        {r.label}
                      </span>
                      {r.kind && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400 shrink-0">
                          {r.kind}
                        </span>
                      )}
                      {showTasks && r.internal && (
                        <AudiencePills audience="internal" className="ml-auto shrink-0" />
                      )}
                    </a>
                  </li>
                ))}
              </ul>
            )}
            {/* Staff with nothing here still get the way in — an empty section
                is otherwise indistinguishable from one you cannot add to. */}
            {resources.length === 0 && showTasks && (
              <p className="text-xs text-zinc-600">{`No reference material on this ${noun} yet.`}</p>
            )}

            </EditInPlace>
            </div>
            {/* Whatever a course was given that isn't a map, a document or an
                album: a permit portal, the client's own site. Nothing here is
                editable — these arrive from elsewhere, and the one link the
                team actually keeps is the album, which lives in its own
                section. */}
            {otherLinks.length > 0 && (
            <div className={BETWEEN_BLOCKS}>
            <EditInPlace
              label="Edit links"
              title="Links"
              editor={null}
            >
            {(linkRows ?? []).length > 0 && (
              <div className="space-y-3">
                {PURPOSE_ORDER.map((purpose) => {
                  // Albums of every kind are shown in the Album section.
                  const rows = otherLinks.filter((l) => l.purpose === purpose)
                  if (rows.length === 0) return null
                  return (
                    <div key={purpose}>
                      <p className="text-[11px] uppercase tracking-wide text-zinc-500 mb-1.5">
                        {PURPOSE_META[purpose].label}
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        {rows.map((l) => (
                          <a
                            key={l.id}
                            href={l.url}
                            target="_blank"
                            rel="noreferrer"
                            className={`inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full border transition-colors ${
                              showTasks && l.audience === 'internal'
                                ? `${CHIP.instructors.chip} ${CHIP.instructors.hover}`
                                : `${CHIP.links.chip} ${CHIP.links.hover}`
                            }`}
                          >
                            {linkLabel(l)}
                            {showTasks && (
                              <span className={l.audience === 'internal' ? CHIP.instructors.tail : CHIP.links.tail}>
                                · {l.audience === 'internal' ? 'instructors' : 'students'}
                              </span>
                            )}
                          </a>
                        ))}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
            </EditInPlace>
            </div>
            )}
          </Section>
          </NavPanel>
        )}




        {/* What it costs and what we told the client it costs. Internal in the
            strongest sense on this page — instructors never see it, and the
            toggle takes it away rather than dimming it. */}
        {hasPricing && (
          <NavPanel id="pricing">
          <Section id="pricing">
            <CoursePricingEditor
              instanceId={id}
              course={inst as unknown as React.ComponentProps<typeof CoursePricingEditor>['course']}
              contacts={coursePocs}
              instructorCount={plannedInstructorCount(inst, (instructors ?? []).length)}
              crewRoles={(instructors ?? []).map((r) => r.role as string | null)}
              currentUserId={userId ?? ''}
            />
          </Section>
          </NavPanel>
        )}

        </CourseNav>
        </CourseModeProvider>

        {teachSections.length === 0 && !buildSections?.length && (
          <p className="text-zinc-500 text-sm">{`Nothing has been added to this ${noun} yet.`}</p>
        )}
      </div>
    </main>
  )
}

// One line of a gear list. Pulled out of the list body because a line inside a
// choice has to read exactly like a line outside one — same name, same models,
// same note — or the alternatives look like a different kind of thing from the
// gear around them.
type GearLineEntry = {
  id: string; gear_item_id: string | null; name: string | null; note: string | null
  url: string | null; quantity: string | null
  qty_each: number | null; qty_per_students: number | null
  gear_items: { name: string; brand: string | null; url: string | null } | null
  gear_entry_options: { sort_order: number; gear_items: { name: string; brand: string | null } | null }[]
}

function GearLine({
  e, students, staff, card,
}: {
  e: GearLineEntry
  // The course's maximum, for the rows that count by it. A student's list is
  // what one person packs, so per-head gear reads as one and only shared kit —
  // one between four — shows the number the group ends up with.
  students: number | null
  /** Staff read the same list to pack the van, so they get what the editor and
      the printed sheet give them: the total for this roster and the rule it
      came from. Three renderings of one list that disagree about the number is
      how the wrong amount of gear gets loaded. */
  staff?: boolean
  // A slot of a multi-slot line draws as a card, so the slots read as peers
  // beside each other rather than as separate requirements stacked up. The
  // operator between them is drawn by whatever holds them.
  card?: boolean
}) {
  const name = e.name ?? (e.gear_items ? productName(e.gear_items) : null) ?? 'Item'
  const url = e.url ?? e.gear_items?.url
  // "Descent device — Petzl Rig or Grigri" when the line accepts more than one
  // model.
  const { detail } = gearLabel(
    name,
    [...(e.gear_entry_options ?? [])]
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((o) => o.gear_items)
      .filter(Boolean)
      .map((g) => ({ name: productName(g!) }))
  )
  // One person's share. "Bring one" is what a list for one person means by
  // saying nothing, so a per-head row prints no number at all.
  const qty = gearQuantity(e, { students, view: staff ? 'course' : 'person' })

  return (
    <li className={card
      ? 'flex-1 min-w-[13rem] rounded border border-zinc-800/70 bg-zinc-900/40 px-3 py-2 text-sm'
      : 'pl-3 pr-4 py-2 text-sm'}
    >
      <div className="flex items-center gap-2 flex-wrap">
        {url ? (
          <a href={url} target="_blank" rel="noreferrer" className="hover:text-pr-red-light transition-colors">{name}</a>
        ) : name}
        {/* Type, then model, then whatever is said about it — the hierarchy
            carried by size and colour rather than by a box around the model. */}
        {detail && <span className="text-xs text-zinc-400">{detail}</span>}
        {/* Right-aligned into a column of its own for staff, the way the
            editor sets it out: down thirty rows the number is what you are
            scanning for, and inline it lands somewhere different on every
            line. A student's list has one number at most and no column. */}
        {staff ? (
          // Fixed widths, and the rule before the number — the same two cells
          // in the same order as the editor, so a list read here and the same
          // list open for editing line up column for column.
          <>
            <span className="ml-auto shrink-0 w-24 text-right text-[11px] text-zinc-600">
              {qty.rule ? qty.rule.toLowerCase() : ''}
            </span>
            <span className="shrink-0 w-16 text-right text-[11px] font-semibold text-teal-300 tabular-nums">
              {qty.text ?? ''}
            </span>
          </>
        ) : (
          qty.text && <span className="text-[11px] text-zinc-500">× {qty.text}</span>
        )}
      </div>
      {e.note && <p className="text-[11px] text-zinc-500 mt-0.5">{e.note}</p>}
    </li>
  )
}
