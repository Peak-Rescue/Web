import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { canSeePnl } from '@/lib/pnl-access'
import { createAdminClient } from '@/lib/supabase/admin'
import Link from 'next/link'
import MyTasksList from '@/components/MyTasksList'
import { loadMyOpenTasks, loadMyDoneTasks } from '@/lib/course-tasks'
import CourseCalendar, { type CalendarCourse } from '@/components/CourseCalendar'
import StaffingInterestList from '@/components/StaffingInterestList'
import { courseShortName, courseEventTitle, crewFirstNames, isSession, sessionTimeLabel } from '@/lib/courses'
import NextMeetingCard from '@/components/NextMeetingCard'
import { meetingStarted } from '@/lib/meetings'
import { courseCapabilityCategories } from '@/lib/capabilities'
import { todayHere } from '@/lib/course-clock'
import { slotsToStaff } from '@/lib/course-readiness'
import { readViewAs, viewAsSelf } from '@/lib/view-as'
import ViewAsMenu from '@/components/ViewAsMenu'
import { roleLabel, ROLE_BADGE, asInstanceRole } from '@/lib/staffing-roles'
import PrimaryStar from '@/components/PrimaryStar'

export default async function AdminPage({ searchParams }: { searchParams: Promise<{ cal?: string; scope?: string; cat?: string }> }) {
  const { cal, scope, cat } = await searchParams
  // Everyone lands on the whole calendar: for an admin that is every
  // course, for an instructor it is already narrowed to their disciplines
  // below. ?scope=mine is how you say otherwise, and it has to be an
  // explicit value now that an absent param means "all".
  const showAllCourses = scope !== 'mine'
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const admin = createAdminClient()
  const today = todayHere()

  type InstRow = {
    id: string
    ref_number: number
    course_type: string
    course_category?: string | null
    custom_title: string | null
    client_name: string | null
    location: string | null
    starts_at: string | null
    ends_at: string | null
    status: string
    instructor_slots?: number | null
    internal?: boolean | null
    custom_categories?: string[] | null
    start_time?: string | null
    video_url?: string | null
    all_staff?: boolean | null
    series_id?: string | null
    instance_instructors?: { role: string; in_charge?: boolean | null; topic?: string | null; instructors: { name: string } | null }[] | null
  }
  // What a calendar chip is drawn from, for the two reads that fetch courses
  // nobody assigned the viewer to.
  const CAL_COLS =
    'id, ref_number, course_type, course_category, custom_title, custom_categories, client_name, location, starts_at, ends_at, status, instructor_slots, internal, start_time, video_url, all_staff, series_id, instance_instructors(role, in_charge, topic, instructors(name))'
  // Profile gate + personalized data in one parallel round.
  const [{ data: profile }, { data: assignmentRows }, myTasks, myDoneTasks, allInstancesRes, { data: inviteRows }, { data: capRow }, { data: hoursRow }, { data: allStaffRows }, { data: meetingInviteRows }, { data: rsvpRows }, { data: myInterestRows }] = await Promise.all([
    admin.from('profiles').select('role, first_name, last_name, email').eq('id', user.id).single(),
    admin
      .from('instance_instructors')
      .select('role, in_charge, course_instances!inner(id, ref_number, course_type, course_category, custom_title, client_name, location, starts_at, ends_at, status, internal, start_time, all_staff, video_url, series_id, instance_instructors(role, in_charge, topic, instructors(name))), instructors!inner(profile_id)')
      .eq('instructors.profile_id', user.id),
    loadMyOpenTasks(admin, user.id),
    loadMyDoneTasks(admin, user.id, today),
    showAllCourses
      ? admin
          .from('course_instances')
          .select(CAL_COLS)
          .neq('status', 'cancelled')
      : Promise.resolve({ data: null }),
    admin
      .from('course_interest_invites')
      // The crew rides along for the answered ones below: "has it filled yet"
      // is half of why somebody comes back to an invite they already replied to.
      .select('token, interested, note, course_instances!inner(id, ref_number, course_type, custom_title, client_name, location, starts_at, ends_at, status, instructor_slots, instance_instructors(role, in_charge)), instructors!inner(profile_id)')
      .eq('instructors.profile_id', user.id)
      .not('sent_at', 'is', null),
    showAllCourses
      ? admin.from('instructors').select('instructor_capabilities(category)').eq('profile_id', user.id).maybeSingle()
      : Promise.resolve({ data: null }),
    // Almost nobody has this on, and the tile below is the only thing that
    // reads it — but it rides along in the round that is already happening
    // rather than costing a trip of its own.
    admin.from('instructors').select('id, active, hours_via_admin').eq('profile_id', user.id).maybeSingle(),
    // The sessions everyone is welcome at, which "My courses" would otherwise
    // hide from everybody but whoever is teaching that week. "All courses"
    // already has them in its own read.
    showAllCourses
      ? Promise.resolve({ data: null })
      : admin.from('course_instances').select(CAL_COLS).eq('all_staff', true).neq('status', 'cancelled'),
    // And the ones the viewer was named on, which neither scope would find:
    // they are not on the crew, and an internal course is nobody else's.
    admin
      .from('meeting_invites')
      .select(`course_instances!inner(${CAL_COLS}), instructors!inner(profile_id)`)
      .eq('instructors.profile_id', user.id)
      .neq('course_instances.status', 'cancelled'),
    // The viewer's own answers, for the mark on each meeting and the card.
    admin
      .from('meeting_rsvps')
      .select('instance_id, going, instructors!inner(profile_id)')
      .eq('instructors.profile_id', user.id),
    // Every interest row the viewer has, asked or self-raised, so a chip can
    // say where they stand and open the same answer page.
    showAllCourses
      ? admin
          .from('course_interest_invites')
          .select('instance_id, token, interested, responded_at, instructors!inner(profile_id)')
          .eq('instructors.profile_id', user.id)
      : Promise.resolve({ data: null }),
  ])

  if (!['admin', 'instructor'].includes(profile?.role ?? '')) redirect('/dashboard')

  const isAdmin = profile?.role === 'admin'
  // Purely a display role; the access gate above uses the real one.
  const self = viewAsSelf(profile?.role)
  const viewAs = await readViewAs(profile?.role)
  // A student's portal home is /dashboard — a different route, not a thinner
  // version of this one. Previewing as a student means going there, and the
  // chip over there is what brings you back.
  if (viewAs === 'student') redirect('/dashboard')
  const showAsAdmin = viewAs ? false : isAdmin
  const displayName = [profile?.first_name, profile?.last_name].filter(Boolean).join(' ').trim()
    || profile?.email
    || user.email

  const myAssignments = (assignmentRows ?? [])
    .map((a) => ({ role: a.role as string, inCharge: Boolean(a.in_charge), inst: a.course_instances as unknown as InstRow }))
    .filter((c) => c.inst && c.inst.status !== 'cancelled')

  const myCourses = myAssignments
    .filter((c) => !c.inst.ends_at || c.inst.ends_at >= today)
    .sort((a, b) => (a.inst.starts_at ?? '9999').localeCompare(b.inst.starts_at ?? '9999'))

  // A course you ran on Friday drops off this page on Saturday, and the only
  // ways back were a scope switch, the calendar, or the courses list — none of
  // which say "the one you just finished". The student's own dashboard has
  // shown them a Finished list all along; this is the same list for the people
  // who taught it, folded because a crew accumulates far more of them than a
  // student does.
  const myPast = myAssignments
    .filter((c) => c.inst.ends_at && c.inst.ends_at < today)
    .sort((a, b) => (b.inst.starts_at ?? '').localeCompare(a.inst.starts_at ?? ''))

  const assignedIds = new Set(
    (assignmentRows ?? []).map((a) => (a.course_instances as unknown as InstRow).id)
  )

  // Staffing-interest invites for courses the viewer isn't already assigned to.
  // Three bounds, all shared by the answered ones below: not cancelled, not yet
  // over, not already theirs. A course that has run or been called off is done
  // asking and done being answered, and once somebody is on the crew the
  // question has been settled by somebody else — it belongs in Your courses
  // from then on, not in a list about being asked.
  const myInvites = (inviteRows ?? [])
    .map((r) => ({
      token: r.token as string,
      interested: r.interested as boolean | null,
      inst: r.course_instances as unknown as InstRow,
    }))
    .filter(
      (r) =>
        r.inst &&
        r.inst.status !== 'cancelled' &&
        (!r.inst.ends_at || r.inst.ends_at >= today) &&
        !assignedIds.has(r.inst.id)
    )
    .sort((a, b) => (a.inst.starts_at ?? '9999').localeCompare(b.inst.starts_at ?? '9999'))

  const liveInvites = myInvites.filter((r) => r.interested === null)

  // The ones already answered, folded. They were cut from this page in
  // September for spending its best space on the small chance of a change of
  // mind, and the email's link was called their permanent home. It isn't one:
  // the two reasons people come back — changing the answer, and seeing whether
  // the crew filled without them — both need a door that isn't an inbox, and
  // the inbox here has failed before. Folded rather than restored to full
  // height, because the original objection about the space was right.
  //
  // Same test for a full crew the courses list and the staffing page use:
  // every slot has a name and one of them is leading. Read from the row's own
  // crew, so it is as live as the page — which is the point, since a yes given
  // three weeks ago says nothing about who has been staffed since.
  const answeredInvites = myInvites
    .filter((r) => r.interested !== null)
    .map((r) => {
      const crew = r.inst.instance_instructors ?? []
      const wanted = slotsToStaff(r.inst.instructor_slots)
      return {
        ...r,
        interested: r.interested as boolean,
        crew: crew.length,
        wanted,
        filled: crew.length >= wanted && crew.some((c) => c.in_charge),
      }
    })

  // Calendar: assigned courses by default, every course when scope=all (past
  // months included so back-navigation isn't empty), cancelled excluded.
  // Instructors' "All courses" is scoped to their teaching disciplines: courses
  // whose type falls under a category they hold (lead or assist), plus
  // anything they're assigned to. Admins see everything.
  // Chips only link where the viewer can actually open the course portal.
  const myCategories = new Set(
    ((capRow?.instructor_capabilities ?? []) as { category: string }[]).map((c) => c.category)
  )
  const myRsvp = new Map((rsvpRows ?? []).map((r) => [r.instance_id as string, r.going as boolean]))
  const invitedRows = (meetingInviteRows ?? []).map((r) => r.course_instances as unknown as InstRow)
  const invitedIds = new Set(invitedRows.map((i) => i.id))
  // Internal courses (instructor development, CE) are the exception to the
  // discipline rule: a canyon course laid on for three people would otherwise
  // show to every canyon-qualified instructor, who then wonders why they
  // weren't asked. Only the crew on it — and admins — see it at all.
  const calendarSource: InstRow[] = showAllCourses
    ? ((allInstancesRes.data ?? []) as unknown as InstRow[]).filter(
        (i) =>
          showAsAdmin ||
          assignedIds.has(i.id) ||
          // Said to be for everyone, or for the viewer by name — the two
          // things that outrank the rule about internal courses below.
          i.all_staff ||
          invitedIds.has(i.id) ||
          (!i.internal &&
            courseCapabilityCategories(i.course_type, i.custom_categories).some((c) => myCategories.has(c)))
      )
    : [
        ...(assignmentRows ?? []).map((a) => a.course_instances as unknown as InstRow),
        ...[...((allStaffRows ?? []) as unknown as InstRow[]), ...invitedRows].filter(
          (i, n, all) => !assignedIds.has(i.id) && all.findIndex((x) => x.id === i.id) === n
        ),
      ]
  // Chip labels mirror the Google Calendar event titles: name — client —
  // location — crew first names, whoever is running it first.
  const chipCrew = (i: InstRow) =>
    crewFirstNames(
      (i.instance_instructors ?? [])
        .filter((r) => r.instructors)
        .map((r) => ({ role: r.role, in_charge: r.in_charge, name: r.instructors!.name }))
    )
  // A course an instructor could be asked to work and has not been put on:
  // its chip opens a card that lets them say so. Only on "All courses",
  // which is where a course they are not on can be seen at all.
  const myInterest = new Map(
    ((myInterestRows ?? []) as { instance_id: string; token: string; interested: boolean | null; responded_at: string | null }[])
      .map((r) => [r.instance_id, r])
  )
  const interestFor = (i: InstRow): CalendarCourse['interest'] => {
    if (showAsAdmin || assignedIds.has(i.id) || i.internal || i.all_staff || isSession(i)) return undefined
    if (i.status === 'cancelled' || i.status === 'completed') return undefined
    if ((i.ends_at ?? i.starts_at ?? '') < today) return undefined
    const row = myInterest.get(i.id)
    const crew = (i.instance_instructors ?? []).length
    return {
      token: row?.token ?? null,
      answer: row?.responded_at ? row.interested : null,
      needsCrew: !i.instructor_slots || crew < slotsToStaff(i.instructor_slots),
    }
  }
  const calendarCourses: CalendarCourse[] = calendarSource
    .filter((i) => i && i.status !== 'cancelled' && i.starts_at && i.ends_at)
    .map((i) => ({
      id: i.id,
      label: [sessionTimeLabel(i), courseEventTitle(i, chipCrew(i))].filter(Boolean).join(' '),
      time: sessionTimeLabel(i),
      status: i.status,
      starts_at: i.starts_at!,
      ends_at: i.ends_at! >= i.starts_at! ? i.ends_at! : i.starts_at!,
      // A meeting's page is open to everyone it is for, so its chip goes there
      // like any course the viewer is on — the Join button and the answer
      // are both on it.
      href: showAsAdmin || assignedIds.has(i.id) || (isSession(i) && (i.all_staff || invitedIds.has(i.id)))
        ? `/portal/${i.id}`
        : undefined,
      rsvp: isSession(i) ? myRsvp.get(i.id) ?? null : undefined,
      noClass: isSession(i) && !(i.instance_instructors ?? []).some((r) => r.in_charge),
      category: i.course_category ?? null,
      internal: !!i.internal,
      refNumber: i.ref_number,
      name: courseShortName(i.course_type, i.custom_title),
      client: i.client_name,
      location: i.location,
      crew: chipCrew(i),
      interest: interestFor(i),
    }))

  const calMonth = /^\d{4}-\d{2}$/.test(cal ?? '') ? cal! : today.slice(0, 7)

  // The next meeting the viewer is expected at, for the card above the
  // calendar — the one meeting nearly everybody is asking about.
  const nextMeeting = calendarSource
    .filter((i) => i && i.status !== 'cancelled' && i.starts_at && i.starts_at >= today && isSession(i) && !meetingStarted(i))
    .sort((a, b) => a.starts_at!.localeCompare(b.starts_at!) || (a.start_time ?? '').localeCompare(b.start_time ?? ''))[0]
  const nextTeachers = [...(nextMeeting?.instance_instructors ?? [])]
    .filter((r) => r.instructors)
    .sort((a, b) => Number(Boolean(b.in_charge)) - Number(Boolean(a.in_charge)))
  const canAnswer = Boolean(hoursRow?.id && hoursRow.active !== false)
  const nextMeetingDate = nextMeeting?.starts_at
    ? new Date(`${nextMeeting.starts_at}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
    : ''

  const homeHref = ({ all = showAllCourses, month = cal }: { all?: boolean; month?: string } = {}) => {
    const q = new URLSearchParams()
    if (month) q.set('cal', month)
    q.set('scope', all ? 'all' : 'mine')
    if (cat) q.set('cat', cat)
    const s = q.toString()
    return s ? `/admin?${s}` : '/admin'
  }


  // Portal destinations, grouped: personal tools render as cards, admin
  // consoles as dense rows under one Administration header.
  type PortalLink = {
    title: string
    desc: string
    href: string
    icon: React.ReactNode
    section: 'personal' | 'admin'
  }
  const svgProps = {
    xmlns: 'http://www.w3.org/2000/svg',
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.5,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  } as const
  const portalLinks: PortalLink[] = [
    {
      title: 'My Profile',
      desc: 'Manage your bio, photo, and certifications',
      href: '/instructor',
      section: 'personal',
      icon: (
        <svg {...svgProps}>
          <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>
        </svg>
      ),
    },
    {
      title: 'My Expense Reports',
      desc: 'File and track your reimbursement requests',
      href: '/instructor/expenses',
      section: 'personal',
      icon: (
        <svg {...svgProps}>
          <rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/><line x1="6" y1="15" x2="10" y2="15"/>
        </svg>
      ),
    },
    {
      title: 'All Instructor Profiles',
      desc: 'Certifications, disciplines, and portal access',
      href: '/admin/instructors',
      section: 'personal',
      icon: (
        <svg {...svgProps} viewBox="0 0 72 24">
          <circle cx="12" cy="7" r="4"/><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/>
          <circle cx="36" cy="7" r="4"/><path d="M44 21v-2a4 4 0 0 0-4-4H32a4 4 0 0 0-4 4v2"/>
          <circle cx="60" cy="7" r="4"/><path d="M68 21v-2a4 4 0 0 0-4-4H56a4 4 0 0 0-4 4v2"/>
        </svg>
      ),
    },
    // Only for the people ADP will not let key their own hours in. For
    // everyone else the tile would be a door onto a page that redirects.
    //
    // Fourth rather than third: the grid is two columns, so a tile sits under
    // the one two places ahead of it. Here that is the expense report, which
    // is the thing it is a sibling of — you file one and you send the other.
    ...(hoursRow?.hours_via_admin
      ? [
          {
            title: 'My Hours',
            desc: 'Build your pay period and send it to be entered',
            href: '/instructor/hours',
            section: 'personal' as const,
            icon: (
              <svg {...svgProps}>
                <circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" />
              </svg>
            ),
          },
        ]
      : []),
    {
      title: 'Employee Documents',
      desc: 'Handbook, policies, and employment paperwork',
      href: '/admin/employee-info',
      section: 'personal',
      icon: (
        <svg {...svgProps}>
          <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>
        </svg>
      ),
    },
    {
      title: 'Courses',
      desc: 'Schedule and manage courses and jobs',
      href: '/admin/courses',
      section: 'admin',
      icon: (
        <svg {...svgProps}>
          <rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/><path d="M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01"/>
        </svg>
      ),
    },
    {
      title: 'Tasks',
      desc: 'Assign work that belongs to no course',
      href: '/admin/tasks',
      section: 'admin',
      icon: (
        <svg {...svgProps}>
          <path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>
        </svg>
      ),
    },
    {
      title: 'Expense Admin',
      desc: "Everyone's reports, rates, and per-course spending",
      href: '/admin/expenses',
      section: 'admin',
      icon: (
        <svg {...svgProps}>
          <line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>
        </svg>
      ),
    },
    {
      title: 'Contact Submissions',
      desc: 'Messages from the public contact form',
      href: '/admin/contact',
      section: 'admin',
      icon: (
        <svg {...svgProps}>
          <rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>
        </svg>
      ),
    },
    {
      title: 'Gallery',
      desc: 'Upload and manage public gallery photos',
      href: '/admin/gallery',
      section: 'admin',
      icon: (
        <svg {...svgProps}>
          <rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>
        </svg>
      ),
    },
    {
      title: 'Gear Catalog',
      desc: 'The kit our lists are built from, and the models that satisfy each type',
      href: '/admin/gear',
      section: 'admin',
      icon: (
        <svg {...svgProps}>
          <path d="M20.5 7.3l-8-4.6a1 1 0 0 0-1 0l-8 4.6a1 1 0 0 0-.5.87v9.26a1 1 0 0 0 .5.87l8 4.6a1 1 0 0 0 1 0l8-4.6a1 1 0 0 0 .5-.87V8.17a1 1 0 0 0-.5-.87z"/><path d="M3.3 7.7L12 12.8l8.7-5.1M12 22V12.8"/>
        </svg>
      ),
    },
    {
      title: 'Gear Orders',
      desc: 'Lists and prices for a team to look over and buy from us, with or without a course',
      href: '/admin/gear/orders',
      section: 'admin',
      icon: (
        <svg {...svgProps}>
          <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>
        </svg>
      ),
    },
    {
      title: 'Billing',
      desc: 'Hand a course to Harken to invoice, see what has been paid, and say who hears about it',
      href: '/admin/billing',
      section: 'admin',
      icon: (
        <svg {...svgProps}>
          <rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/><path d="M6 15h4"/>
        </svg>
      ),
    },
    // Two people's door, not every admin's (lib/pnl-access.ts).
    ...(canSeePnl(user.id, profile?.role) ? [{
      title: 'Profit & Loss',
      desc: 'What every course brought in, what it cost and what was left',
      href: '/admin/pnl',
      section: 'admin' as const,
      icon: (
        <svg {...svgProps}>
          <path d="M3 3v18h18"/><path d="M8 17v-5M13 17V8M18 17v-7"/>
        </svg>
      ),
    }] : []),
    {
      title: 'Clients',
      desc: 'Who we train, filed so the same team is found again rather than added twice',
      href: '/admin/clients',
      section: 'admin',
      icon: (
        <svg {...svgProps}>
          <path d="M3 6h7M3 12h7M3 18h7"/><path d="M14 6h7M17 12h4M17 18h4"/><path d="M14 6v12h3M14 12h3"/>
        </svg>
      ),
    },
    {
      // Under Your tools rather than Administration: instructors read the
      // library too, and this was two cards sitting in different sections of
      // the same page with the same list of nouns under each.
      title: 'Content Library',
      desc: 'Look something up, or see what a course is built from',
      href: '/admin/library',
      section: 'personal',
      icon: (
        <svg {...svgProps}>
          <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>
        </svg>
      ),
    },
  ]
  const fmtRange = (c: InstRow) => {
    const f = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    if (!c.starts_at) return 'dates TBD'
    return c.ends_at && c.ends_at !== c.starts_at ? `${f(c.starts_at)} – ${f(c.ends_at)}` : f(c.starts_at)
  }

  return (
    <main className="min-h-screen bg-zinc-950 text-white pt-16 md:pt-20">
      <div className="max-w-4xl mx-auto px-4 py-10">
        <div className="mb-8 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold">Portal</h1>
          <span
            className={`px-2.5 py-1 rounded-full text-xs font-semibold uppercase tracking-wider border ${
              showAsAdmin
                ? 'bg-pr-red/15 border-pr-red/40 text-pr-red'
                : 'bg-teal-900/40 border-teal-700 text-teal-300'
            }`}
          >
            {showAsAdmin ? 'Admin' : 'Instructor'}
          </span>
          {displayName && (
            <span className="text-sm text-zinc-500">Signed in as {displayName}</span>
          )}
          {self && (
            <div className="ml-auto">
              <ViewAsMenu self={self} viewAs={viewAs ?? ''} />
            </div>
          )}
        </div>


        {/* The heading names what is open, so it only appears when something
            is. With every invite answered the section is just the fold, whose
            own line says what it holds — a header claiming a course wants
            staffing when the only thing left is your own answer, already
            given, is a line that lies to be tidy. */}
        {(liveInvites.length > 0 || answeredInvites.length > 0) && (
          <section className={liveInvites.length > 0 ? 'mb-10' : 'mb-6'}>
            {liveInvites.length > 0 && (
              <h2 className="text-sm font-medium text-zinc-500 uppercase tracking-wide mb-3">Courses looking for staff</h2>
            )}
            <StaffingInterestList
              items={liveInvites.map((r) => ({
                token: r.token,
                title: courseShortName(r.inst.course_type, r.inst.custom_title),
                client: r.inst.client_name,
                meta: `${fmtRange(r.inst)}${r.inst.location ? ` · ${r.inst.location}` : ''}`,
              }))}
              answered={answeredInvites.map((r) => ({
                token: r.token,
                title: courseShortName(r.inst.course_type, r.inst.custom_title),
                client: r.inst.client_name,
                meta: `${fmtRange(r.inst)}${r.inst.location ? ` · ${r.inst.location}` : ''}`,
                interested: r.interested,
                filled: r.filled,
                crew: r.crew,
                wanted: r.wanted,
              }))}
            />
          </section>
        )}

        {(myTasks.length > 0 || myDoneTasks.length > 0) && (
          // The heading names what is open. With nothing open the section is
          // the fold and its own line says what it holds, the same way the
          // staffing list above stops claiming a course wants staffing once
          // you've answered.
          <section className={myTasks.length > 0 ? 'mb-10' : 'mb-6'}>
            {myTasks.length > 0 && (
              <h2 className="text-sm font-medium text-zinc-500 uppercase tracking-wide mb-3">Your open tasks</h2>
            )}
            <MyTasksList tasks={myTasks} done={myDoneTasks} />
          </section>
        )}

        {/* Open on arrival. The month is the thing most often being checked
            against, and a fold that has to be opened every visit is a fold
            everyone opens every visit. It still closes if you want it gone. */}
        {nextMeeting && (
          <NextMeetingCard
            instanceId={nextMeeting.id}
            mine={myRsvp.get(nextMeeting.id) ?? null}
            canAnswer={canAnswer}
            brief={`${courseShortName(nextMeeting.course_type, nextMeeting.custom_title)} · ${nextMeetingDate}`}
            actions={
              <>
                {nextMeeting.video_url && (
                  <a href={nextMeeting.video_url} target="_blank" rel="noopener noreferrer" className="text-xs text-zinc-300 underline underline-offset-2 hover:text-white">
                    Join video call
                  </a>
                )}
                {nextMeeting.series_id && (
                  <Link href={`/portal/series/${nextMeeting.series_id}`} className="text-xs text-zinc-400 underline underline-offset-2 hover:text-white">
                    Teaching sign-up
                  </Link>
                )}
              </>
            }
          >
            <p className="mt-1.5 text-sm text-zinc-400">
              <Link href={`/portal/${nextMeeting.id}`} className="font-semibold text-white hover:underline">
                {courseShortName(nextMeeting.course_type, nextMeeting.custom_title)}
              </Link>
              {' · '}
              {nextMeetingDate}
              {sessionTimeLabel(nextMeeting) && ` · ${sessionTimeLabel(nextMeeting)} Mountain`}
              {nextMeeting.location && ` · ${nextMeeting.location}`}
              {' · '}
              {nextTeachers.length > 0 ? (
                <span className="text-zinc-300">
                  {nextTeachers.map((t) => (t.topic ? `${t.instructors!.name} — ${t.topic}` : t.instructors!.name)).join(' · ')}
                </span>
              ) : (
                <span className="text-amber-300">No class yet</span>
              )}
            </p>
          </NextMeetingCard>
        )}

        <details open className="mb-10 group">
          <summary className="cursor-pointer list-none flex items-center gap-2 text-sm font-medium text-zinc-500 uppercase tracking-wide select-none">
            <span className="text-zinc-600 text-xs transition-transform group-open:rotate-90">▶</span>
            {/* Not "Your calendar" — the toggle underneath switches between
                your courses and everyone's, so the heading would contradict
                itself half the time. The toggle says whose it is. */}
            Calendar
          </summary>
          <div className="mt-3">
            <div className="flex gap-1 mb-3 text-xs">
              {/* Toggles carry the shown month so switching whose courses
                  these are keeps you on the month you were looking at. */}
              <Link
                href={homeHref({ all: false, month: calMonth })}
                scroll={false}
                className={`px-2.5 py-1 rounded-full border transition-colors ${
                  !showAllCourses
                    ? 'bg-zinc-800 border-zinc-600 text-white'
                    : 'border-zinc-800 text-zinc-500 hover:text-zinc-300'
                }`}
              >
                My courses
              </Link>
              <Link
                href={homeHref({ all: true, month: calMonth })}
                scroll={false}
                className={`px-2.5 py-1 rounded-full border transition-colors ${
                  showAllCourses
                    ? 'bg-zinc-800 border-zinc-600 text-white'
                    : 'border-zinc-800 text-zinc-500 hover:text-zinc-300'
                }`}
              >
                All courses
              </Link>
            </div>
            <CourseCalendar
              month={calMonth}
              basePath="/admin"
              courses={calendarCourses}
              category={cat}
              params={{ scope: showAllCourses ? 'all' : 'mine' }}
              newHref={showAsAdmin ? '/admin/courses?new=1#new-course' : undefined}
            />
          </div>
        </details>

        {myCourses.length > 0 && (
          <section className="mb-10">
            <h2 className="text-sm font-medium text-zinc-500 uppercase tracking-wide mb-3">Your upcoming courses</h2>
            <div className="space-y-2">
              {myCourses.map((c) => (
                <div
                  key={c.inst.id}
                  className="flex items-center justify-between gap-3 px-4 py-3 bg-zinc-900 border border-zinc-800 rounded-lg hover:border-pr-red transition-colors"
                >
                  <Link href={`/portal/${c.inst.id}`} className="min-w-0 flex-1">
                    <p className="text-sm font-medium truncate">
                      {courseShortName(c.inst.course_type, c.inst.custom_title)}
                      {c.inst.client_name && <span className="text-zinc-400 font-normal"> · {c.inst.client_name}</span>}
                    </p>
                    <p className="text-xs text-zinc-500 mt-0.5">
                      {fmtRange(c.inst)}
                      {c.inst.location ? ` · ${c.inst.location}` : ''}
                    </p>
                  </Link>
                  {/* Two questions, two kinds of mark. The band is a pill,
                      because a band is a category. Running it is a star, because
                      it is a fact about you on this course — and as two pills
                      they read as one fact with a qualifier. */}
                  <span className="shrink-0 flex items-center gap-1.5">
                    {c.inCharge && (
                      <span className="flex items-center gap-1 text-teal-300" title="You are primary on this course">
                        <PrimaryStar />
                        <span className="text-[10px] font-bold uppercase tracking-wider">Primary</span>
                      </span>
                    )}
                    <span className={`text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded-full border ${ROLE_BADGE[asInstanceRole(c.role)]}`}>
                      {roleLabel(c.role)}
                    </span>
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* The ones behind you, folded. The student's dashboard has always
            shown them the same thing; the people who taught it had no way back
            to it at all once the end date passed.

            "Your past courses", matching the "Your upcoming courses" directly
            above word for word — the two are the same list either side of
            today, and a heading that says so is one less thing to work out.
            "Finished" also claimed more than it knew: a course can end without
            having finished in any satisfying sense. */}
        {myPast.length > 0 && (
          <details className="mb-10 group">
            <summary className="cursor-pointer list-none flex items-center gap-2 text-sm font-medium text-zinc-500 uppercase tracking-wide hover:text-zinc-300 transition-colors">
              <span aria-hidden className="text-zinc-600 text-xs transition-transform group-open:rotate-90">▶</span>
              Your past courses
              <span className="text-zinc-600 normal-case tracking-normal">{myPast.length}</span>
            </summary>
            <div className="space-y-2 mt-3">
              {myPast.map((c) => (
                <div
                  key={c.inst.id}
                  className="flex items-center justify-between gap-3 px-4 py-3 bg-zinc-900/60 border border-zinc-800 rounded-lg hover:border-zinc-600 transition-colors"
                >
                  <Link href={`/portal/${c.inst.id}`} className="min-w-0 flex-1">
                    <p className="text-sm truncate text-zinc-400">
                      {courseShortName(c.inst.course_type, c.inst.custom_title)}
                      {c.inst.client_name && <span className="text-zinc-500"> · {c.inst.client_name}</span>}
                    </p>
                    <p className="text-xs text-zinc-600 mt-0.5">{fmtRange(c.inst)}</p>
                  </Link>
                </div>
              ))}
            </div>
          </details>
        )}


        <section className="mb-10">
          <h2 className="text-sm font-medium text-zinc-500 uppercase tracking-wide mb-3">Your tools</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {portalLinks.filter((l) => l.section === 'personal').map((l) => (
              <Link
                key={l.href}
                href={l.href}
                className="p-6 rounded-lg bg-zinc-900 border border-zinc-800 hover:border-pr-red transition-colors"
              >
                <div className="mb-3 text-pr-red [&>svg]:h-7 [&>svg]:w-auto">{l.icon}</div>
                <h3 className="font-semibold text-lg mb-1">{l.title}</h3>
                <p className="text-zinc-400 text-sm">{l.desc}</p>
              </Link>
            ))}
          </div>
        </section>

        {showAsAdmin && (
          <section>
            <h2 className="text-sm font-medium text-zinc-500 uppercase tracking-wide mb-3 flex items-center gap-2">
              Administration
              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider bg-pr-red/15 border border-pr-red/40 text-pr-red">
                Admin
              </span>
            </h2>
            <div className="space-y-2">
              {portalLinks.filter((l) => l.section === 'admin').map((l) => (
                <Link
                  key={l.href}
                  href={l.href}
                  className="flex items-center gap-4 px-4 py-3 bg-zinc-900 border border-zinc-800 rounded-lg hover:border-pr-red transition-colors"
                >
                  <div className="shrink-0 text-pr-red [&>svg]:h-[22px] [&>svg]:w-auto">{l.icon}</div>
                  <div className="min-w-0">
                    <h3 className="font-medium text-sm">{l.title}</h3>
                    <p className="text-xs text-zinc-500 truncate">{l.desc}</p>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        )}
      </div>
    </main>
  )
}
