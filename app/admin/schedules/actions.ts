'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { templateOffering } from '@/lib/library'
import { scheduleDayNumber } from '@/lib/courses'

// Who may edit a running order, in two steps: who is asking, then whether
// this particular schedule is theirs to touch.
//
// It is two steps because the answer depends on the course behind the row, and
// days and blocks only know their parent — so the instance has to be looked up
// before the question can be asked. Every write resolves it first and then
// authorizes, rather than authorizing on the way past.
async function whoIsAsking() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Not authenticated')
  const admin = createAdminClient()
  const { data: profile } = await admin.from('profiles').select('role').eq('id', user.id).single()
  return { admin, userId: user.id, isSiteAdmin: profile?.role === 'admin' }
}

type Asker = Awaited<ReturnType<typeof whoIsAsking>>

// A course's running order belongs to the people running that course. An
// assigned instructor sets tomorrow's plan far more often than an admin does,
// and making them ask for it is how the plan ends up in a text message instead
// of on the page everyone is reading.
//
// A template belongs to no course, which is exactly why it stays admin-only:
// editing one reaches every course built from it afterwards, and that is not a
// blast radius to hand out with a course assignment. Null instance means
// template — the same test, deliberately, so a new caller that forgets to
// resolve its course is refused rather than waved through.
async function mayEdit(asker: Asker, instanceId: string | null) {
  if (asker.isSiteAdmin) return
  if (!instanceId) throw new Error('Not authorized')
  const { data } = await asker.admin
    .from('instance_instructors')
    .select('id, instructors!inner(profile_id)')
    .eq('instance_id', instanceId)
    .eq('instructors.profile_id', asker.userId)
    .maybeSingle()
  if (!data) throw new Error('Not authorized')
}

function touch(instanceId?: string | null) {
  // Templates are browsed on the library's schedule shelf, so every edit has to
  // reach that page — a template has no course to refresh instead.
  revalidatePath('/admin/library')
  if (instanceId) {
    revalidatePath(`/admin/courses/${instanceId}`)
    revalidatePath(`/portal/${instanceId}`)
  }
}

type Admin = ReturnType<typeof createAdminClient>

// Every write reaches for the course the edit belongs to so the course and
// portal pages both refresh — days and blocks only know their parent.
async function instanceOfSchedule(admin: Admin, scheduleId: string) {
  const { data } = await admin.from('course_schedules').select('instance_id').eq('id', scheduleId).single()
  return data?.instance_id ?? null
}

async function instanceOfDay(admin: Admin, dayId: string) {
  const { data } = await admin
    .from('schedule_days')
    .select('course_schedules(instance_id)')
    .eq('id', dayId)
    .single()
  return (data?.course_schedules as unknown as { instance_id: string | null } | null)?.instance_id ?? null
}

// ─── Schedules ──────────────────────────────────────────────────────────────

// A course has one running order, and until now nothing said so.
//
// Both ways of starting one — blank, and from a template — inserted a row
// without ever asking whether the course already had one, and the course page
// then read a single schedule back without saying which. So a second schedule
// was invisible: the copy landed, the page went on rendering the first, and
// the only thing the click appeared to do was nothing. Clicked again, it
// silently made a third.
//
// Returns the id of an existing schedule to fill rather than duplicate — one
// that exists but has no days is a shell, and filling it is what the click
// meant. A schedule with days in it is somebody's work, so this refuses
// instead, and says what to do about it.
async function scheduleSlotFor(admin: Admin, instanceId: string | null | undefined) {
  if (!instanceId) return null
  const { data } = await admin
    .from('course_schedules')
    .select('id, schedule_days(id)')
    .eq('instance_id', instanceId)
  const rows = (data ?? []) as unknown as { id: string; schedule_days: { id: string }[] }[]
  const filled = rows.find((r) => r.schedule_days.length > 0)
  if (filled) {
    throw new Error('This course already has a schedule. Delete it first if you want to start over.')
  }
  return rows[0]?.id ?? null
}

export async function createSchedule(input: {
  name?: string
  instanceId?: string | null
  courseType?: string | null
  isTemplate?: boolean
  days?: number
}) {
  const asker = await whoIsAsking()
  // A template is nobody's course, so asking for one asks for admin.
  await mayEdit(asker, input.isTemplate ? null : input.instanceId ?? null)
  const admin = asker.admin
  const shell = input.isTemplate ? null : await scheduleSlotFor(admin, input.instanceId)
  const { data, error } = shell
    ? await admin.from('course_schedules').select('id').eq('id', shell).single()
    : await admin
      .from('course_schedules')
      .insert({
        name: input.name?.trim().slice(0, 120) || 'Schedule',
        instance_id: input.instanceId ?? null,
        course_type: input.isTemplate ? templateOffering(input.courseType) : input.courseType ?? null,
        is_template: input.isTemplate ?? false,
      })
      .select('id')
      .single()
  if (error) throw new Error(error.message)

  // A schedule with no days is a dead end — seed the days the course runs so
  // there's somewhere to type.
  const days = Math.min(Math.max(input.days ?? 0, 0), 30)
  if (days > 0) {
    const { error: e2 } = await admin.from('schedule_days').insert(
      Array.from({ length: days }, (_, i) => ({
        schedule_id: data.id,
        title: `Day ${i + 1}`,
        sort_order: i,
      }))
    )
    if (e2) throw new Error(e2.message)
  }

  touch(input.instanceId)
  return { id: data.id }
}

export async function updateSchedule(
  id: string,
  patch: {
    name?: string
    overview?: string | null
    objectives?: string[]
    // Library metadata — how a template is found on the shelf.
    description?: string | null
    courseType?: string | null
    /** Several, like a library item's. See 256. */
    courseTypes?: string[]
    /** A PlaceSelect value — `region:`, `venue:` or `site:` — resolved here
        to the three columns, the same ladder a library row stores. */
    place?: string
    /** The document behind it, where it is a written-down list. See 258. */
    url?: string | null
    /** Whose it is. See 262. */
    clientId?: string | null
    disciplines?: string[]
    topics?: string[]
  }
) {
  const asker = await whoIsAsking()
  const admin = asker.admin
  const instanceId = await instanceOfSchedule(admin, id)
  await mayEdit(asker, instanceId)
  const update: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if (patch.name !== undefined) update.name = patch.name.trim().slice(0, 120) || 'Schedule'
  if (patch.overview !== undefined) update.overview = patch.overview?.trim() || null
  if (patch.objectives !== undefined) {
    update.objectives = patch.objectives.map((o) => o.trim()).filter(Boolean)
  }
  if (patch.description !== undefined) update.description = patch.description?.trim() || null
  if (patch.courseType !== undefined) update.course_type = patch.courseType || null
  // The list. course_type stays written for now so a deploy in either order
  // keeps matching — see 256.
  if (patch.courseTypes !== undefined) {
    update.course_types = patch.courseTypes
    update.course_type = patch.courseTypes[0] ?? null
  }
  if (patch.url !== undefined) update.url = patch.url?.trim() || null
  if (patch.clientId !== undefined) update.client_id = patch.clientId
  if (patch.place !== undefined) {
    const { resolvePlaceValue } = await import('@/lib/library-file')
    Object.assign(update, await resolvePlaceValue(admin, patch.place))
  }
  if (patch.disciplines !== undefined) update.disciplines = [...new Set(patch.disciplines)]
  if (patch.topics !== undefined) {
    update.topics = [...new Set(patch.topics.map((t) => t.trim()).filter(Boolean))]
  }
  const { error } = await admin.from('course_schedules').update(update).eq('id', id)
  if (error) throw new Error(error.message)
  touch(instanceId)
}

export async function deleteSchedule(id: string) {
  const asker = await whoIsAsking()
  const admin = asker.admin
  const instanceId = await instanceOfSchedule(admin, id)
  await mayEdit(asker, instanceId)
  const { error } = await admin.from('course_schedules').delete().eq('id', id)
  if (error) throw new Error(error.message)
  touch(instanceId)
}

// ─── Days ───────────────────────────────────────────────────────────────────

export async function addScheduleDay(scheduleId: string, title?: string) {
  const asker = await whoIsAsking()
  const admin = asker.admin
  const instanceId = await instanceOfSchedule(admin, scheduleId)
  await mayEdit(asker, instanceId)
  const [{ data: rows }, dayZero] = await Promise.all([
    admin.from('schedule_days').select('sort_order')
      .eq('schedule_id', scheduleId)
      .order('sort_order', { ascending: false }),
    hasDayZero(admin, scheduleId),
  ])
  const next = rows?.length ? (rows[0].sort_order as number) + 1 : 0

  const { error } = await admin.from('schedule_days').insert({
    schedule_id: scheduleId,
    title: title?.trim() || `Day ${scheduleDayNumber(rows?.length ?? 0, dayZero)}`,
    sort_order: next,
  })
  if (error) throw new Error(error.message)
  touch(instanceId)
}

async function hasDayZero(admin: Admin, scheduleId: string) {
  const { data, error } = await admin.from('course_schedules').select('day_zero').eq('id', scheduleId).single()
  if (error) throw new Error(error.message)
  return Boolean(data.day_zero)
}

/** A day in front of the first one, dated the day before the course starts.
    The flag is claimed before the day is written, so a second click finds it
    taken rather than adding another. */
export async function addDayZero(scheduleId: string) {
  const asker = await whoIsAsking()
  const admin = asker.admin
  const instanceId = await instanceOfSchedule(admin, scheduleId)
  await mayEdit(asker, instanceId)
  const { data: claimed, error } = await admin
    .from('course_schedules').update({ day_zero: true })
    .eq('id', scheduleId).eq('day_zero', false).select('id')
  if (error) throw new Error(error.message)
  if (!claimed?.length) return

  const { data: first } = await admin
    .from('schedule_days').select('sort_order')
    .eq('schedule_id', scheduleId)
    .order('sort_order').limit(1).maybeSingle()
  const { error: e2 } = await admin.from('schedule_days').insert({
    schedule_id: scheduleId,
    title: 'Day 0',
    sort_order: first ? (first.sort_order as number) - 1 : 0,
  })
  if (e2) {
    // The flag without its day would call Day 1 "Day 0".
    await admin.from('course_schedules').update({ day_zero: false }).eq('id', scheduleId)
    throw new Error(e2.message)
  }
  touch(instanceId)
}

export async function updateScheduleDay(
  id: string,
  patch: {
    title?: string
    location?: string | null
    site_id?: string | null
    notes?: string | null
    objectives?: string[]
    // The morning: the hour we meet, an override of the site's place for this
    // day only, and the sentence that is true of this morning and no other.
    meeting_point?: string | null
    meeting_point_id?: string | null
    meeting_time?: string | null
  }
) {
  const asker = await whoIsAsking()
  const admin = asker.admin
  const instanceId = await instanceOfDay(admin, id)
  await mayEdit(asker, instanceId)
  const update: Record<string, unknown> = {}
  if (patch.title !== undefined) update.title = patch.title.trim().slice(0, 200) || 'Day'
  if (patch.location !== undefined) update.location = patch.location?.trim() || null
  if (patch.site_id !== undefined) update.site_id = patch.site_id || null
  // A day at a site is named by the site. Typed words beside it were a second
  // answer to "where" — "Knucklehead" under Knucklehead Canyon — and they
  // went stale the day the canyon was renamed.
  if (patch.site_id) update.location = null
  if (patch.notes !== undefined) update.notes = patch.notes?.trim() || null
  if (patch.objectives !== undefined) {
    update.objectives = patch.objectives.map((o) => o.trim().slice(0, 300)).filter(Boolean)
  }
  if (patch.meeting_point !== undefined) update.meeting_point = patch.meeting_point?.trim() || null
  if (patch.meeting_point_id !== undefined) update.meeting_point_id = patch.meeting_point_id || null
  if (patch.meeting_time !== undefined) update.meeting_time = patch.meeting_time?.trim().slice(0, 40) || null
  const { error } = await admin.from('schedule_days').update(update).eq('id', id)
  if (error) throw new Error(error.message)
  touch(instanceId)
}

// Swap a day with the one beside it.
//
// Order is the only thing that moves. A day's date is not stored — it is read
// off its position in the running order — so the dates, the "Day N" gutter
// labels and the folding of days already behind us all follow the swap on
// their own. Everything else about a day (its outline, its morning, its site,
// its attachments) hangs off the row and travels with it.
//
// The two rows are written one at a time, which means a reader landing between
// the writes sees two days sharing a sort_order. Days are read with a sort
// that has no tie-break, so the worst that page shows is the pair in an
// arbitrary order for a few milliseconds — not a lost day. Parking one row on
// a sentinel first would cost a third write to close a window nobody can act
// inside.
export async function moveScheduleDay(dayId: string, direction: 'up' | 'down') {
  const asker = await whoIsAsking()
  const admin = asker.admin
  const instanceId = await instanceOfDay(admin, dayId)
  await mayEdit(asker, instanceId)

  const { data: me } = await admin
    .from('schedule_days').select('id, schedule_id, sort_order, title').eq('id', dayId).single()
  if (!me) throw new Error('That day no longer exists')

  // The neighbour is the nearest day on that side, not sort_order ± 1 — gaps
  // open up every time a day is deleted, and an off-by-one gap would make the
  // arrow do nothing rather than move the day.
  const up = direction === 'up'
  const { data: neighbour } = await admin
    .from('schedule_days')
    .select('id, sort_order, title')
    .eq('schedule_id', me.schedule_id)
    .filter('sort_order', up ? 'lt' : 'gt', me.sort_order)
    .order('sort_order', { ascending: !up })
    .limit(1)
    .maybeSingle()
  // Already at the end. The arrows are disabled there, so this is a stale page
  // or a second click, and neither is worth an error.
  if (!neighbour) return

  // Days seeded by "add a day" are titled "Day 3", and a card whose title
  // already begins that way prints no gutter number — so a bare swap would
  // leave "Day 3" sitting in slot four. A title still on its default follows
  // its new position; a title someone actually wrote is theirs, and is left
  // exactly as it is.
  const dayZero = await hasDayZero(admin, me.schedule_id as string)
  const renumber = (title: string, order: number) =>
    /^day\s*\d+$/i.test(title.trim()) ? `Day ${scheduleDayNumber(order, dayZero)}` : title

  // Where each lands, counted: sort_order has gaps, and a Day 0 sits below
  // zero until the days are next reordered.
  const { count: before } = await admin
    .from('schedule_days').select('id', { count: 'exact', head: true })
    .eq('schedule_id', me.schedule_id).lt('sort_order', me.sort_order)
  const was = before ?? 0
  const lands = new Map([[me.id, up ? was - 1 : was + 1], [neighbour.id, was]])

  for (const [row, order] of [[me, neighbour.sort_order], [neighbour, me.sort_order]] as const) {
    const { error } = await admin
      .from('schedule_days')
      .update({ sort_order: order, title: renumber(row.title as string, lands.get(row.id)!) })
      .eq('id', row.id)
    if (error) throw new Error(error.message)
  }

  touch(instanceId)
}

// The whole order in one write, for the arrows. They move a day on screen the
// moment they're pressed and send only once the presses stop — so a day
// carried four places costs one save and one page rebuild, not four of each
// with the arrows locked between them.
//
// Takes the full order rather than a list of moves: what's on screen is the
// order someone chose, and sending that is the same whether they got there in
// one press or six. The list has to be exactly this schedule's days — a day
// added or removed elsewhere since the page loaded would otherwise be dropped
// from the order or slotted into a schedule it isn't in.
export async function reorderScheduleDays(scheduleId: string, dayIds: string[]) {
  const asker = await whoIsAsking()
  const admin = asker.admin
  const instanceId = await instanceOfSchedule(admin, scheduleId)
  await mayEdit(asker, instanceId)

  const { data: rows, error: readError } = await admin
    .from('schedule_days').select('id, sort_order, title').eq('schedule_id', scheduleId)
  if (readError) throw new Error(readError.message)
  const byId = new Map((rows ?? []).map((r) => [r.id as string, r]))
  if (dayIds.length !== byId.size || new Set(dayIds).size !== dayIds.length || dayIds.some((id) => !byId.has(id))) {
    throw new Error('The schedule changed since this page loaded. Reload and try again.')
  }

  // Same rule as the single swap above: a title still on its "Day 3" default
  // follows its new position, and one someone wrote is left alone.
  const dayZero = await hasDayZero(admin, scheduleId)
  const renumber = (title: string, order: number) =>
    /^day\s*\d+$/i.test(title.trim()) ? `Day ${scheduleDayNumber(order, dayZero)}` : title

  // Only the rows that actually moved, and in parallel: sort_order carries no
  // unique constraint, so two rows sharing a value mid-write is harmless.
  const writes = dayIds.flatMap((id, order) => {
    const row = byId.get(id)!
    const title = renumber(row.title as string, order)
    if (row.sort_order === order && title === row.title) return []
    return [admin.from('schedule_days').update({ sort_order: order, title }).eq('id', id)]
  })
  const results = await Promise.all(writes)
  const failed = results.find((r) => r.error)
  if (failed?.error) throw new Error(failed.error.message)

  touch(instanceId)
}

export async function removeScheduleDay(id: string) {
  const asker = await whoIsAsking()
  const admin = asker.admin
  const instanceId = await instanceOfDay(admin, id)
  await mayEdit(asker, instanceId)
  // Removing Day 0 ends there being one; otherwise the next day would inherit
  // its number and the day before the course.
  const { data: day } = await admin
    .from('schedule_days').select('schedule_id').eq('id', id).maybeSingle()
  let zeroOf: string | null = null
  if (day && await hasDayZero(admin, day.schedule_id as string)) {
    const { data: first } = await admin
      .from('schedule_days').select('id').eq('schedule_id', day.schedule_id)
      .order('sort_order').limit(1).maybeSingle()
    if (first?.id === id) zeroOf = day.schedule_id as string
  }
  const { error } = await admin.from('schedule_days').delete().eq('id', id)
  if (error) throw new Error(error.message)
  if (zeroOf) {
    const { error: e2 } = await admin.from('course_schedules').update({ day_zero: false }).eq('id', zeroOf)
    if (e2) throw new Error(e2.message)
  }
  touch(instanceId)
}

// ─── Blocks ─────────────────────────────────────────────────────────────────

// ─── Templates ──────────────────────────────────────────────────────────────

const SOURCE_SELECT =
  'name, overview, objectives, day_zero, schedule_days(id, title, location, site_id, notes, objectives, sort_order, schedule_blocks(id, parent_id, title, time_label, location, sort_order))'

type BlockRow = { id: string; parent_id: string | null; title: string; time_label: string | null; location: string | null; sort_order: number }
type DayRow = { id: string; title: string; location: string | null; site_id: string | null; notes: string | null; objectives: string[] | null; sort_order: number; schedule_blocks: BlockRow[] }

// Lay one schedule's days onto another. Shared by "start from a template" and
// "save back into a template" so the two carry the same thing.
//
// Two writes, whatever the size of the schedule. It used to be one insert per
// day and then one per block, each awaited before the next was sent — a
// five-day template with forty-five lines on it was fifty round trips to the
// database, in series, while the person who clicked watched nothing happen.
//
// What forced that shape was needing each new row's id back before anything
// could point at it: a block's parent_id has to be the *copy* of its parent,
// so the blocks were copied a level at a time, each level waiting on the ids
// the level above had just been given. Minting the ids here instead settles
// every parent_id before a single row is sent, which collapses the levels and
// the per-row waiting together.
async function copyDaysInto(admin: Admin, source: { schedule_days?: unknown }, scheduleId: string) {
  const days = ((source.schedule_days ?? []) as unknown as DayRow[]).sort((a, b) => a.sort_order - b.sort_order)
  if (!days.length) return 0

  const dayRows = days.map((d) => ({
    id: crypto.randomUUID(),
    schedule_id: scheduleId, title: d.title, location: d.location, site_id: d.site_id,
    notes: d.notes, objectives: d.objectives ?? [], sort_order: d.sort_order,
  }))

  const blockRows = days.flatMap((d, i) => {
    const blocks = [...(d.schedule_blocks ?? [])].sort((a, b) => a.sort_order - b.sort_order)
    // Scoped to the day, because that is as far as a parent_id ever reaches.
    // A line whose parent didn't come with it lands as a topic instead — the
    // same thing a stray sub-topic does everywhere else in the schedule.
    const idFor = new Map(blocks.map((b) => [b.id, crypto.randomUUID()]))
    return blocks.map((b) => ({
      id: idFor.get(b.id)!,
      day_id: dayRows[i].id,
      parent_id: b.parent_id ? idFor.get(b.parent_id) ?? null : null,
      title: b.title, time_label: b.time_label, location: b.location, sort_order: b.sort_order,
    }))
  })

  // Days first: a block's day_id has to have somewhere to land.
  const { error } = await admin.from('schedule_days').insert(dayRows)
  if (error) throw new Error(error.message)

  if (blockRows.length) {
    const { error: e2 } = await admin.from('schedule_blocks').insert(blockRows)
    if (e2) throw new Error(e2.message)
  }

  return days.length
}

// Copy a schedule — a template onto a course, or a course's schedule into a
// brand new template. Days and blocks are copied, not referenced, so the two
// drift apart from here.
export async function copySchedule(
  sourceId: string,
  target: { instanceId?: string | null; isTemplate?: boolean; name?: string; courseType?: string | null }
) {
  const asker = await whoIsAsking()
  const admin = asker.admin
  // The target is what gets written, so the target is what is authorized —
  // starting a course from a template is a write to the course, not to the
  // template. Asking for a new template asks for admin.
  await mayEdit(asker, target.isTemplate ? null : target.instanceId ?? null)

  const { data: src } = await admin
    .from('course_schedules').select(`is_template, instance_id, ${SOURCE_SELECT}`).eq('id', sourceId).single()
  if (!src) throw new Error('Schedule not found')
  // And the source is read, so it has to be a source this person could already
  // read: the shelf's templates, or a course they are on. Guessing a uuid is
  // not a realistic attack, but "copy any schedule by id" is not a capability
  // worth leaving lying around either.
  if (!src.is_template) await mayEdit(asker, src.instance_id as string | null)

  // Onto a course that already has an empty schedule, this fills that one.
  // Onto a course with a real one, it refuses rather than quietly stacking a
  // second underneath it.
  const shell = target.isTemplate ? null : await scheduleSlotFor(admin, target.instanceId)
  const fields = {
    name: target.name?.trim() || src.name,
    overview: src.overview,
    objectives: src.objectives ?? [],
    day_zero: src.day_zero,
  }
  const { data: created, error } = shell
    ? await admin.from('course_schedules').update(fields).eq('id', shell).select('id').single()
    : await admin
      .from('course_schedules')
      .insert({
        ...fields,
        instance_id: target.instanceId ?? null,
        is_template: target.isTemplate ?? false,
        course_type: target.isTemplate ? templateOffering(target.courseType) : target.courseType ?? null,
      })
      .select('id').single()
  if (error) throw new Error(error.message)

  const days = await copyDaysInto(admin, src, created.id)

  touch(target.instanceId)
  return { id: created.id, days }
}

// Push a run's schedule back over the template it came from. Explicit click
// only, and it replaces the days wholesale — what stays is the template's shelf
// identity: name, description, tags. Courses already built from it keep their
// own copy.
export async function saveScheduleIntoTemplate(sourceId: string, templateId: string) {
  const asker = await whoIsAsking()
  const admin = asker.admin
  // The write lands on a template, which every future course reads.
  await mayEdit(asker, null)
  if (sourceId === templateId) throw new Error('That schedule is the template')

  const { data: target } = await admin
    .from('course_schedules').select('id, name, is_template').eq('id', templateId).single()
  if (!target) throw new Error('That template no longer exists')
  if (!target.is_template) throw new Error('That isn’t a template')

  const { data: src } = await admin
    .from('course_schedules').select(SOURCE_SELECT).eq('id', sourceId).single()
  if (!src) throw new Error('Schedule not found')

  // Days cascade to their blocks, so this clears the whole running order.
  const { error: e1 } = await admin.from('schedule_days').delete().eq('schedule_id', templateId)
  if (e1) throw new Error(e1.message)

  const days = await copyDaysInto(admin, src, templateId)

  // The overview and objectives describe the course, not the delivery, so they
  // travel with the days.
  const { error: e2 } = await admin
    .from('course_schedules')
    .update({ overview: src.overview, objectives: src.objectives ?? [], day_zero: src.day_zero, updated_at: new Date().toISOString() })
    .eq('id', templateId)
  if (e2) throw new Error(e2.message)

  touch()
  return { name: target.name as string, days }
}

// The outline editor hands back a whole day at once — every row, in order,
// each one either a topic or a sub-topic of the topic above it. Blocks carry
// no identity anything else points at, so replacing them wholesale is both
// simpler and safer than diffing rows that were reordered mid-sentence.
// Topic, sub-topic, and the detail under that — the deepest the outline editor
// lets a line go, and the deepest a day is stored.
const MAX_DEPTH = 2

export async function replaceDayOutline(
  dayId: string,
  rows: { title: string; timeLabel?: string | null; location?: string | null; depth: number }[],
  // Mid-sentence saves stay quiet. Revalidating tells the router the course
  // page is stale, and re-rendering that page means re-reading its gear
  // catalog, roster and staffing — a second of work nobody asked for while
  // you're still typing. The outline on screen is already right; the rest of
  // the page finds out when you're done with it.
  opts?: { quiet?: boolean }
) {
  const asker = await whoIsAsking()
  const admin = asker.admin
  // Resolved even on a quiet save: what quiet skips is telling the pages to
  // re-render, not finding out whose day this is.
  const instanceId = await instanceOfDay(admin, dayId)
  await mayEdit(asker, instanceId)

  const clean = rows
    .map((r) => ({
      title: r.title.trim().slice(0, 300),
      time: r.timeLabel?.trim().slice(0, 60) || null,
      // Carried through the rewrite. The day is deleted and re-inserted on
      // every save, so a column the caller doesn't send is a column erased.
      location: r.location?.trim().slice(0, 120) || null,
      depth: Math.min(Math.max(Math.trunc(r.depth) || 0, 0), MAX_DEPTH),
    }))
    .filter((r) => r.title)

  const { error: eDel } = await admin.from('schedule_blocks').delete().eq('day_id', dayId)
  if (eDel) throw new Error(eDel.message)

  // Lines are levelled before they're stored: a line only ever sits one step
  // deeper than the one above it, so a sub-topic before any topic — or a
  // sub-sub-topic under nothing — lands a level out rather than disappearing.
  // The editor clamps the same way, so this is a backstop, not a surprise.
  const levels: { row: (typeof clean)[number]; parent: number; order: number }[][] =
    Array.from({ length: MAX_DEPTH + 1 }, () => [])
  // Where the most recent line at each level sits in its own list, so the line
  // below it knows which one it hangs off.
  const last = new Array<number>(MAX_DEPTH + 1).fill(-1)
  let prevDepth = -1
  for (const r of clean) {
    const depth = Math.min(r.depth, prevDepth + 1)
    const parent = depth === 0 ? -1 : last[depth - 1]
    levels[depth].push({ row: r, parent, order: levels[depth].filter((n) => n.parent === parent).length })
    last[depth] = levels[depth].length - 1
    prevDepth = depth
  }

  // Every line in one insert, parents and children together. This used to go a
  // level at a time — a line can't name its parent until that parent has an id
  // — and then match the ids that came back by parent and sort_order, because
  // insert order is not something the database ever promised to keep. Minting
  // the ids up here knows every parent_id before anything is sent, so the
  // levels collapse into one write and the matching has nothing left to get
  // wrong. Postgres checks the self-reference at the end of the statement, so
  // a sub-topic may arrive alongside its own parent.
  const ids = levels.map((nodes) => nodes.map(() => crypto.randomUUID()))
  const blocks = levels.flatMap((nodes, depth) => nodes.map((n, i) => ({
    id: ids[depth][i],
    day_id: dayId,
    parent_id: n.parent === -1 ? null : ids[depth - 1]?.[n.parent] ?? null,
    title: n.row.title,
    time_label: n.row.time,
    location: n.row.location,
    sort_order: n.order,
  })))

  if (blocks.length) {
    const { error } = await admin.from('schedule_blocks').insert(blocks)
    if (error) throw new Error(error.message)
  }

  if (!opts?.quiet) touch(instanceId)
}

// The other half of a quiet save: once the typing stops, tell the pages that
// read this day about it, without writing anything.
export async function touchDay(dayId: string) {
  const asker = await whoIsAsking()
  const instanceId = await instanceOfDay(asker.admin, dayId)
  await mayEdit(asker, instanceId)
  touch(instanceId)
}
