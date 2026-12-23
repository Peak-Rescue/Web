'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Tick } from './UpdateComposer'
import AttachmentFields, { withLinkDraft } from './AttachmentFields'
import { ChipRow } from '@/components/LinkChip'
import Coords from '@/components/Coords'
import PinField from '@/components/PinField'
import { pinFromCoords } from '@/lib/pin'
import { errorFrom } from '@/lib/action-result'
import { Linkified, shortUrl, urlsIn } from '@/lib/linkify'
import CloseButton from '@/components/CloseButton'
import PencilIcon from '@/components/PencilIcon'
import MeetingPointForm from '@/app/admin/sites/MeetingPointForm'
import type { MeetingLink, MeetingFile } from '@/lib/meeting-details'
import type { UpdateLink, UpdateAttachment, UpdateAudience } from './update-actions'
import type { NotifyCounts } from '@/lib/course-notify'
import { announceMeetingDetails, type Retry } from './update-actions'
import ResendMissed from '@/components/ResendMissed'
import { saveDayMeetingDetails } from './logistics-actions'
import { fileDayMeetingPoint, dayMeetingPointFilingOptions, keepLinksOnMeetingPoint } from '@/app/admin/sites/actions'
import { meetingDayLabel } from '@/lib/meeting-details'

// The picker's value for a one-off spot typed below rather than filed.
const ELSEWHERE = 'elsewhere'

// A meetup as the picker knows it: enough to show what picking it means.
type Meetup = {
  id: string
  name: string
  directions?: string | null
  coords?: string | null
  links?: MeetingLink[] | null
  venue_id?: string | null
  venue_name?: string | null
  region_code?: string | null
}

// Meeting point and time: read as two facts, edited in place, and announced
// with the same composer the Updates section uses.
//
// The micro plan, not the venue — the schedule already says which crag. This
// is the lot and the tree and the hour, decided late and sometimes changed the
// morning of, which is why it is editable here rather than only from admin.
//
// Always a schedule day. There was a course-level twin of this block sitting
// at the top of Updates, for a course with no schedule, and the two were a
// second answer to one question waiting to disagree. Where we meet is part of
// the day's plan, so it belongs to the day — and a course with no schedule has
// nowhere to say it, which is honest: it isn't ready to run.
export default function MeetingDetails({
  instanceId,
  dayId,
  meetingDate,
  meetingPoint,
  meetingPointId,
  meetsElsewhere,
  meetingCoords = null,
  meetingPoints = [],
  canFileToLibrary = false,
  siteMeetup = null,
  siteName = null,
  venueId = null,
  venueName = null,
  regionCode = null,
  resolved,
  meetingTime,
  links,
  inheritedLinks = [],
  files,
  canEdit,
  notifyCounts,
  announcedDates,
  folded,
}: {
  instanceId: string
  /** The day this morning belongs to. A day has no date of its own — it is
      the Nth date the course runs — so there is no date field to offer. */
  dayId: string
  /** Which calendar date this day falls on, worked out by the caller from the
      course's own dates. Only used for what the announcement calls the day. */
  meetingDate: string | null
  /** The day's own words: a note beside the meetup, or the place itself when
      the day meets somewhere else or there is no meetup to name. */
  meetingPoint: string | null
  /** The meetup this day gathers at, when it has been told to use one other
      than the site's usual. Null means "whatever the canyon usually does",
      which is the right answer nearly every day. */
  meetingPointId: string | null
  /** The words are a one-off place, not a note on the canyon's usual. */
  meetsElsewhere: boolean
  /** The day's own pin, for a place written out rather than picked. */
  meetingCoords?: string | null
  /** Everywhere a day could be told to gather. Empty for anyone who can't
      edit, so a student is sent no list of the company's meetups. */
  meetingPoints?: Meetup[]
  /** Whether a meetup typed onto this day can be filed into the library from
      here. Admins only: the library is shared by every course, and the
      meeting-points table is theirs to write. */
  canFileToLibrary?: boolean
  /** What the site usually uses — so the empty option reads "Grafton lot
      (usual)" rather than the blank that makes a picker look unset, and so
      the same place is never offered twice under two names. */
  siteMeetup?: Meetup | null
  /** The canyon this day is at, which the page already knows. The tick's
      wording depends on it, and fetching it meant the tick said one thing
      and then renamed itself a moment later. */
  siteName?: string | null
  /** The venue this day is at — its canyon's, or the course's when it has
      none. What a kept meeting point is filed under, and whose meeting
      points the picker offers first. */
  venueId?: string | null
  venueName?: string | null
  /** The day's region — its canyon's venue's, or the course's — so the
      picker offers meetups nearby and not the whole library. */
  regionCode?: string | null
  /** What the morning reads as, from `resolveDayMeeting`. */
  resolved: {
    name: string | null
    point: string | null
    from: 'day' | 'day-meetup' | 'site-meetup' | 'course' | null
    coords: string | null
    note: string | null
  }
  meetingTime: string | null
  /** The pin, the gate-code page. Kept with the meeting point rather than on
      the announcement about it — a day later the announcement is somewhere
      down the updates feed. */
  links: MeetingLink[]
  /** The meetup's own pins — the driving link, the gate-code page — written
      once on the meetup and shown on every day that meets there. Kept apart
      from `links` because those are this day's and get saved back to it: fold
      an inherited pin into the draft and editing the morning quietly copies
      the meetup's links onto the day, where correcting them stops reaching. */
  inheritedLinks?: MeetingLink[]
  /** Signed on the server: the bucket is private. */
  files: MeetingFile[]
  canEdit: boolean
  notifyCounts: NotifyCounts
  /** Days this course has already been told about — what makes a further
      announcement for one of them a correction rather than the plan arriving.
      Empty for anyone who can't post. */
  announcedDates: string[]
  /** Fold to a single line — now only for a day with nothing on it, where the
      line is a way in for staff rather than an announcement that nobody knows
      where to go. Days ahead used to fold too, so that only the next morning
      stood open; that hid plans people had come to read, and a day behind us
      is already folded away whole by the day card around this one. */
  folded: boolean
}) {
  const router = useRouter()
  const [editing, setEditing] = useState(false)
  const [open, setOpen] = useState(!folded)
  // Whether there is anything here is a fact, not a preference, so it is
  // re-decided when that changes: fill in an empty morning and the block opens
  // itself onto the answer just written rather than staying shut on it. Either
  // side of that, the toggle is the reader's.
  const [foldedFor, setFoldedFor] = useState(folded)
  if (folded !== foldedFor) {
    setFoldedFor(folded)
    setOpen(!folded)
  }
  // The field opens on day one rather than empty: it is the answer nearly
  // every time, and an empty date box invites the question of whether leaving
  // it blank means today.
  const [date] = useState(meetingDate ?? '')
  const [point, setPoint] = useState(meetingPoint ?? '')
  // The pin goes with the words, saved or not: a one-off lay-by needs a map
  // link as much as a place kept for next year does.
  const [pin, setPin] = useState(meetingCoords ?? '')
  // Picking the usual by name is the same place as leaving it on the usual,
  // and the two used to be two options saved two ways.
  const savedPick = meetsElsewhere ? ELSEWHERE : meetingPointId && meetingPointId !== siteMeetup?.id ? meetingPointId : ''
  const [pointId, setPointId] = useState(savedPick)
  const elsewhere = pointId === ELSEWHERE
  // Whether the words are the place or a note about it. They are the place
  // when the day says so, or when nothing is picked and the canyon has no
  // usual — there is then no other answer for them to sit beside.
  const wordsArePlace = elsewhere || (!pointId && !siteMeetup)
  const pointRef = useRef<HTMLTextAreaElement>(null)
  // A meetup filed from this box joins the picker straight away, before the
  // refresh brings the library back with it in — otherwise the select would
  // be set to an id it has no option for and read as the usual.
  const [filedPoints, setFiledPoints] = useState<Meetup[]>([])
  // Only places this day could plausibly gather: this venue's, and others in
  // the same region. The whole library was offered before, so a Montana course
  // with no meetups of its own opened onto five Maui parking lots. A day with
  // neither a venue nor a region cannot be judged, and keeps the whole list.
  const nearby = (p: Meetup) =>
    (!venueId && !regionCode) || (venueId && p.venue_id === venueId) || (regionCode && p.region_code === regionCode)
  const pickable = [...meetingPoints, ...filedPoints.filter((f) => !meetingPoints.some((p) => p.id === f.id))]
    .filter((p) => p.id !== siteMeetup?.id && (nearby(p) || p.id === savedPick))
  // This venue's first, then the rest under their own venues — the same
  // order the site picker uses, and what makes a Maui lot a Maui option.
  const pickGroups = (() => {
    const here = pickable.filter((p) => venueId && p.venue_id === venueId)
    const rest = new Map<string, Meetup[]>()
    for (const p of pickable) {
      if (here.includes(p)) continue
      const k = p.venue_name ?? 'Elsewhere'
      rest.set(k, [...(rest.get(k) ?? []), p])
    }
    return [
      ...(here.length ? [{ name: venueName ?? 'This venue', points: here }] : []),
      ...[...rest.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([name, points]) => ({ name, points })),
    ]
  })()
  // The meetup the picker is on, read back under it: a name alone left the
  // form looking emptier than the page it opened from, with the directions
  // and the pin that were just on screen nowhere to be seen.
  const pickedMeetup = elsewhere ? null : pointId ? pickable.find((p) => p.id === pointId) ?? null : siteMeetup
  // The meeting point itself, fixed where it is read. It used to be a link to
  // the sites page, then the canyon, then the meetup inside it — four presses
  // to correct a sentence that was already on screen.
  const [editingPlace, setEditingPlace] = useState(false)
  const shownMeetup =
    resolved.from === 'site-meetup' ? siteMeetup
    : resolved.from === 'day-meetup'
      ? (siteMeetup?.id === meetingPointId ? siteMeetup : meetingPoints.find((p) => p.id === meetingPointId) ?? null)
    : null
  const placeForm = (p: Meetup) => (
    <MeetingPointForm
      key={p.id}
      inPlace
      point={{
        id: p.id, name: p.name, venue_id: p.venue_id ?? null,
        directions: p.directions ?? null, coords: p.coords ?? null, links: p.links ?? [], active: true,
      }}
      onDone={() => setEditingPlace(false)}
    />
  )
  const editPlace = (p: Meetup) => (
    <button
      type="button"
      onClick={() => setEditingPlace(true)}
      aria-label={`Edit ${p.name}`}
      className="shrink-0 inline-flex items-center gap-1 rounded border border-zinc-700 px-1.5 py-0.5 text-[11px] text-zinc-300 hover:text-white hover:border-zinc-500 transition-colors"
    >
      <PencilIcon />
      Edit
    </button>
  )
  const [filing, setFiling] = useState(false)
  const loadingOpts = useRef(false)
  // The filing form's draft. Null while closed. venueId stays undefined until
  // someone picks one, so the day's own venue can fill it in when the options
  // arrive without overwriting a choice made while they were loading.
  const [fileDraft, setFileDraft] = useState<{
    name: string
    venueId: string | undefined
    makeSiteUsual: boolean
    /** The day's pins to put on the place as well. Ticked by default: a link
        added while writing a meetup is nearly always about the meetup. */
    keepLinks: string[]
  } | null>(null)
  const [fileOpts, setFileOpts] = useState<Awaited<ReturnType<typeof dayMeetingPointFilingOptions>> | null>(null)

  // Height follows the content rather than the other way round. Reset first:
  // scrollHeight only ever reports growth, so without it the box can grow and
  // never shrink back when text is deleted.
  useEffect(() => {
    const el = pointRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [point, editing])
  const [time, setTime] = useState(meetingTime ?? '')
  const [draftLinks, setDraftLinks] = useState<UpdateLink[]>(links)
  // The morning's own pins that the meetup does not already carry — what
  // there is to offer keeping, and nothing when there is nothing.
  const strayPins = draftLinks.filter(
    (l) => l.url && !(pickedMeetup?.links ?? []).some((x) => x.url === l.url)
  )

  const [linkDraft, setLinkDraft] = useState('')
  const [draftFiles, setDraftFiles] = useState<UpdateAttachment[]>(
    files.map(({ path, filename }) => ({ path, filename }))
  )
  // Telling the course is part of saving, not a screen that follows it. On by
  // default: a meeting point nobody has been told about is the failure this
  // block exists to prevent, so the quiet save is the one you have to ask for.
  const [tell, setTell] = useState(true)
  const [toStudents, setToStudents] = useState(true)
  const [toInstructors, setToInstructors] = useState(true)
  // Same default as the update composer: the copy is the receipt that it went.
  const [copyMe, setCopyMe] = useState(true)
  const [busy, setBusy] = useState(false)
  const [keeping, setKeeping] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<string | null>(null)
  const [retry, setRetry] = useState<Retry | null>(null)
  const lastSend = useRef<{ audience: UpdateAudience; meetingDate: string }>({ audience: 'everyone', meetingDate: '' })

  // The meetup's pins after this day's own — and never the same URL twice,
  // for the day that retyped a meetup's link.
  const shownLinks = [
    ...links,
    ...inheritedLinks.filter((l) => !links.some((own) => own.url === l.url)),
  ]
  // Named, because "where did this come from" is the question behind every
  // stale meeting point.
  const placeWhy =
    resolved.from === 'day-meetup' ? 'Picked for this day'
    : resolved.from === 'site-meetup' ? 'Where this canyon usually meets'
    : resolved.from === 'course' ? 'From the course'
    : null
  // Directions that are only a pasted pin say what the coordinates line does.
  const directions = resolved.point && !(resolved.name && /^\s*-?[\d.]+\s*,\s*-?[\d.]+\s*$/.test(resolved.point))
    ? resolved.point
    : null
  const shownPoint = resolved.name ?? resolved.point
  const isSet = Boolean(shownPoint || resolved.note || meetingTime || shownLinks.length || files.length)
  // A URL pasted into the words, that isn't already a pin. Offered, never
  // taken: the prose renders it as a link either way, so ignoring this costs
  // the reader nothing — it is here for the morning where what you want is the
  // big teal button, not the link three lines into a paragraph. Matched
  // against the draft rather than the saved links so an offer taken stops
  // being offered.
  const pinnable = urlsIn(point).filter((u) => !draftLinks.some((l) => l.url === u))
  const day = meetingDayLabel(meetingDate, null)
  // Which day the announcement will be about, and whether these people have
  // heard about that day already — read from the field being edited, so the
  // line under the button keeps up as the date is picked. The email is written
  // from the same two facts, server-side, where they cannot be stale.
  const announceDay = date || ''
  const draftDay = meetingDayLabel(date || null, null)
  const moved = Boolean(announceDay) && announcedDates.includes(announceDay)
  const audience: UpdateAudience =
    toStudents && toInstructors ? 'everyone' : toInstructors ? 'instructors' : 'students'
  const reach = toStudents || toInstructors ? notifyCounts[audience] : 0

  // Saving and saying so are one press. They were two, with the second box
  // arriving after the first had closed and looked like a receipt — so the
  // question "did that send?" had to be asked of a screen that had already
  // said "Saved".
  async function submit(thenTell: boolean) {
    setBusy(true); setError(null); setResult(null); setRetry(null)
    try {
      const savedLinks = withLinkDraft(draftLinks, linkDraft)
      await saveDayMeetingDetails(dayId, {
        meetingPointId: elsewhere ? null : pointId || null,
        meetsElsewhere: elsewhere,
        meetingPoint: point,
        // Only while the words are the place. A picked meetup brings its own,
        // and a pin left over from before it was picked would contradict it.
        meetingCoords: wordsArePlace ? pin : '',
        meetingTime: time,
        links: savedLinks,
        attachments: draftFiles,
      })
      setDraftLinks(savedLinks); setLinkDraft('')

      if (!thenTell) {
        setEditing(false)
        setResult('Saved. Nobody was emailed.')
        router.refresh()
        return
      }

      const sent = await announceMeetingDetails(instanceId, { audience, meetingDate: date, copyMe })
      setEditing(false)
      setResult(
        sent.emailProblem ??
          `Emailed ${sent.sent === 1 ? '1 person' : `${sent.sent} people`} a link to this page.`
      )
      setRetry(sent.retry)
      // Kept for the retry: it goes to the same day and audience as this one.
      lastSend.current = { audience, meetingDate: date }
      router.refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That didn’t save')
    } finally {
      setBusy(false)
    }
  }

  // Asked for, never automatic: most typed mornings are one-offs — the lay-by
  // on the way, the morning we start at the shop — and a library that filled
  // itself from every one of them would be a picker nobody could read.
  //
  // Opened prefilled with a guess rather than filed on the guess: the first
  // line is usually the name, but the person who typed it is the one who
  // knows what the place is called and which region it serves.
  // The words already written are the directions and the pin box under them
  // is the pin, so keeping a meetup asks only what a day does not: what the
  // place is called, and which venue it belongs to.
  const PIN_IN_TEXT = /-?\d{1,2}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}/
  function openFiling() {
    const text = point.trim()
    // A pasted pin and nothing else is a pin: it is not what the place is
    // called. Moved to the pin box when that is empty, so it is not lost.
    const inText = text.match(PIN_IN_TEXT)?.[0]?.replace(/\s+/g, '') ?? ''
    const onlyAPin = Boolean(inText) && text.replace(PIN_IN_TEXT, '').trim() === ''
    if (onlyAPin && !pin.trim()) { setPin(inText); setPoint('') }
    setError(null)
    // The first line is the guess at the name. Never the canyon's name: a
    // meeting point is named for where it is, and one named after a canyon
    // reads wrong the day a second canyon meets there too.
    const first = onlyAPin ? '' : text.split('\n')[0]
    setFileDraft({
      name: first.replace(/https?:\/\/\S+/gi, '').trim().slice(0, 160),
      venueId: venueId ?? undefined,
      // Kept for the venue, and the canyon's usual only when asked: one
      // morning at a lot is not evidence that the canyon always meets there.
      makeSiteUsual: false,
      keepLinks: draftLinks.map((l) => l.url),
    })
    void ensureOpts()
  }

  // What the kept meetup's directions are: the words, less a first line that
  // only said its name — written once as the name, not twice.
  function directionsFor(name: string): string {
    const [first = '', ...more] = point.trim().split('\n')
    const firstName = first.replace(/https?:\/\/\S+/gi, '').trim()
    return firstName && firstName === name.trim() ? more.join('\n').trim() : point.trim()
  }


  /** The venues, and which canyon this day is at. Asked once, and as soon as
      "New meeting point…" is picked rather than when the form opens: the
      answer decides what the tick under the box is even called. */
  async function ensureOpts() {
    if (fileOpts || loadingOpts.current) return
    loadingOpts.current = true
    try {
      const opts = await dayMeetingPointFilingOptions(dayId)
      setFileOpts(opts)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t load venues')
    } finally {
      loadingOpts.current = false
    }
  }

  async function fileToLibrary() {
    if (!fileDraft) return
    setFiling(true); setError(null)
    try {
      const res = await fileDayMeetingPoint(dayId, {
        name: fileDraft.name,
        directions: directionsFor(fileDraft.name),
        coords: pinFromCoords(pin) ?? '',
        venueId: (fileDraft.venueId ?? fileOpts?.venueId) || null,
        links: [
          ...draftLinks
            .filter((l) => fileDraft.keepLinks.includes(l.url))
            .map((l) => ({ url: l.url, label: l.label ?? '' })),
        ],
        makeSiteUsual: Boolean(siteName) && fileDraft.makeSiteUsual,
      })
      if ('error' in res) { setError(res.error); return }
      setFiledPoints((prev) => [...prev, res])
      setPointId(res.id === siteMeetup?.id ? '' : res.id)
      setPoint('')
      setPin('')
      setFileDraft(null)
      router.refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That didn’t file')
    } finally {
      setFiling(false)
    }
  }

  function discard() {
    setPoint(meetingPoint ?? ''); setPin(meetingCoords ?? ''); setPointId(savedPick); setTime(meetingTime ?? '')
    setDraftLinks(links)
    setLinkDraft('')
    setDraftFiles(files.map(({ path, filename }) => ({ path, filename })))
    setFileDraft(null); setEditingPlace(false)
    setError(null); setEditing(false)
  }

  const fields = (
    <div className="p-3 bg-zinc-900 border border-zinc-700 rounded-lg space-y-3">
      <div className="flex justify-end">
        <CloseButton onClick={discard} disabled={busy} label="Cancel" />
      </div>
      <div className="grid sm:grid-cols-2 gap-3">
        {/* The schedule already decided which day this is — it is the Nth
            date the course runs. Offering a date field here would be a second
            answer, and the two would disagree the moment a course moved. */}
        <p className="sm:col-span-2 text-[11px] uppercase tracking-wide text-zinc-500">
          {draftDay ?? 'This day'}
        </p>
        {/* Which meetup, before the words about it — the place is the answer
            most mornings, and the box under it is for what the place does not
            say. Left alone it is the canyon's usual, named, because an unset
            picker and a picker set to the usual look identical otherwise. The
            usual is offered once: under its own name as well, it was a second
            option that saved the same place a second way. */}
        {(siteMeetup || pickable.length > 0) && (
          <div className="sm:col-span-2">
          <label className="block">
            <span className="flex items-center gap-2 text-[11px] uppercase tracking-wide text-zinc-500 mb-1">
              Meet at
            </span>
            <select
              value={pointId}
              onChange={(e) => {
                // Changing where we meet closes any half-written meetup: it
                // was about the words in the box, and the box has moved on.
                if (fileDraft) setFileDraft(null)
                setEditingPlace(false)
                setPointId(e.target.value)
              }}
              className="w-full bg-zinc-800 border border-zinc-700 rounded px-2 py-1.5 text-sm text-zinc-200 focus:outline-none focus:border-zinc-500"
            >
              <option value="">{siteMeetup ? `${siteMeetup.name} (usual)` : 'New meeting point…'}</option>
              {pickGroups.map((g) => (
                <optgroup key={g.name} label={g.name}>
                  {g.points.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </optgroup>
              ))}
              {/* One entry, not two. "Write it below" and "save a new
                  meeting point" were the same act with a different ending —
                  both are about this day, and both start by writing where we
                  are meeting — so keeping it is a tick under the words rather
                  than a decision to make before writing them. */}
              {siteMeetup && <option value={ELSEWHERE}>New meeting point…</option>}
            </select>
          </label>
            {pickedMeetup && editingPlace && <div className="mt-2">{placeForm(pickedMeetup)}</div>}
            {pickedMeetup && !editingPlace && (canFileToLibrary || pickedMeetup.directions || pickedMeetup.coords || pickedMeetup.links?.length) && (
              <div className="mt-2 px-3 py-2 rounded border border-zinc-800 bg-zinc-950/60 space-y-1.5">
                {canFileToLibrary && <div className="flex justify-end">{editPlace(pickedMeetup)}</div>}
                {pickedMeetup.directions && (
                  <p className="text-sm text-zinc-400 whitespace-pre-line">
                    <Linkified text={pickedMeetup.directions} />
                  </p>
                )}
                {pickedMeetup.coords && (
                  <Coords value={pickedMeetup.coords} className="text-[11px]" />
                )}
                <ChipRow links={pickedMeetup.links ?? []} />
                {/* Filing a new meetup asks which of the morning's pins
                    belong to the place; a day meeting at one that already
                    exists was never asked, so the pin stayed on the day. */}
                {canFileToLibrary && strayPins.length > 0 && (
                  <button
                    type="button"
                    disabled={keeping}
                    onClick={async () => {
                      setKeeping(true)
                      setError(null)
                      try {
                        const r = await keepLinksOnMeetingPoint(
                          pickedMeetup.id,
                          strayPins.map((l) => ({ url: l.url, label: l.label ?? '' }))
                        )
                        if (r?.error) { setError(r.error); return }
                        router.refresh()
                      } catch (e) {
                        setError(errorFrom(e, 'That didn’t save'))
                      } finally {
                        setKeeping(false)
                      }
                    }}
                    className="text-[11px] text-zinc-500 hover:text-zinc-200 underline-offset-2 hover:underline transition-colors disabled:opacity-40"
                  >
                    {keeping
                      ? 'Keeping…'
                      : `Keep ${strayPins.length === 1 ? 'this pin' : `these ${strayPins.length} pins`} on ${pickedMeetup.name}`}
                  </button>
                )}
              </div>
            )}
          </div>
        )}
        {/* Wide, and it grows with what you type. A meeting point is usually
            four words and sometimes a paragraph — where to park, which gate,
            what the water is doing — and a one-line box that scrolls what you
            wrote out of sight is no way to write the second kind. */}
        <label className="block sm:col-span-2">
          <span className="block text-[11px] uppercase tracking-wide text-zinc-500 mb-1">{wordsArePlace ? 'Where' : 'Note for this morning'}</span>
          <textarea
            autoFocus
            ref={pointRef}
            rows={2}
            value={point}
            onChange={(e) => setPoint(e.target.value)}
            className="w-full min-h-[4.5rem] resize-y bg-zinc-800 border border-zinc-700 rounded px-2 py-1.5 text-sm text-zinc-200 leading-relaxed focus:outline-none focus:border-zinc-500"
          />
        </label>
        {/* The day's own pin, whether or not the place is kept. Only while the
            words are the place: under a picked meetup they are a note, and
            the meetup carries the pin. */}
        {wordsArePlace && (
          <div className="sm:col-span-2 -mt-1">
            <PinField
              value={pin}
              onChange={setPin}
              className="w-full bg-zinc-800 border border-zinc-700 rounded px-2 py-1.5 text-sm text-zinc-200 focus:outline-none focus:border-zinc-500"
              labelClassName="block text-[11px] uppercase tracking-wide text-zinc-500 mb-1"
            />
          </div>
        )}
        {/* One decision with a default, so one tick. Two radios where one is
            "do nothing" asks somebody to choose what they already have; a
            morning that belongs to this day alone is what every unticked box
            here already means. */}
        {canFileToLibrary && wordsArePlace && (
          <label className="sm:col-span-2 -mt-1 flex items-center gap-1.5 text-[11px] text-zinc-400 cursor-pointer">
            <input
              type="checkbox"
              disabled={busy}
              checked={Boolean(fileDraft)}
              onChange={(e) => (e.target.checked ? openFiling() : setFileDraft(null))}
              className="accent-pr-red w-3 h-3"
            />
            {/* Says what it is for, not where it is filed: the venue is
                chosen in the form this opens, and naming the course's venue
                here read as the only place it could go. */}
            Save as a meeting point to reuse
          </label>
        )}

        {/* Nested in the day's form rather than a dialog over it: what is
            being filed is the box just above, and covering it would hide the
            words being turned into a meetup. */}
        {fileDraft && (
          <div className="sm:col-span-2 p-3 rounded border border-zinc-700 bg-zinc-950/60 space-y-2">
            <div className="grid sm:grid-cols-2 gap-2">
              <label className="block">
                <span className="block text-[11px] uppercase tracking-wide text-zinc-500 mb-1">Name</span>
                <input
                  autoFocus
                  value={fileDraft.name}
                  onChange={(e) => setFileDraft({ ...fileDraft, name: e.target.value })}
                  className="w-full bg-zinc-800 border border-zinc-700 rounded px-2 py-1.5 text-sm text-zinc-200 focus:outline-none focus:border-zinc-500"
                />
              </label>
              <label className="block">
                <span className="block text-[11px] uppercase tracking-wide text-zinc-500 mb-1">Venue</span>
                <select
                  value={fileDraft.venueId ?? fileOpts?.venueId ?? ''}
                  onChange={(e) => setFileDraft({ ...fileDraft, venueId: e.target.value })}
                  disabled={!fileOpts}
                  className="w-full bg-zinc-800 border border-zinc-700 rounded px-2 py-1.5 text-sm text-zinc-200 focus:outline-none focus:border-zinc-500 disabled:opacity-40"
                >
                  <option value="">{fileOpts ? 'No venue' : 'Loading…'}</option>
                  {fileOpts?.venues.map((v) => (
                    <option key={v.id} value={v.id}>{v.name}</option>
                  ))}
                </select>
              </label>
            </div>
            {/* The pins already on this morning. A driving pin belongs to
                the place and should be there for every course that meets
                here; today's permit does not, so each one is asked about. */}
            {draftLinks.length > 0 && (
              <div className="space-y-1">
                <span className="block text-[11px] uppercase tracking-wide text-zinc-500">Keep on the meeting point</span>
                {draftLinks.map((l) => (
                  <label key={l.url} className="flex items-center gap-1.5 text-[11px] text-zinc-400 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={fileDraft.keepLinks.includes(l.url)}
                      onChange={(e) =>
                        setFileDraft({
                          ...fileDraft,
                          keepLinks: e.target.checked
                            ? [...fileDraft.keepLinks, l.url]
                            : fileDraft.keepLinks.filter((u) => u !== l.url),
                        })
                      }
                      className="accent-pr-red w-3 h-3"
                    />
                    <span className="truncate">{l.label || l.url}</span>
                  </label>
                ))}
              </div>
            )}

            {/* The rarer answer, behind the common one: most kept places are
                somewhere any day here might meet, and only sometimes the
                place this canyon always starts from. */}
            {siteName && (
              <label className="flex items-center gap-1.5 text-[11px] text-zinc-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={fileDraft.makeSiteUsual}
                  onChange={(e) => setFileDraft({ ...fileDraft, makeSiteUsual: e.target.checked })}
                  className="accent-pr-red w-3 h-3"
                />
                {siteName} meets here by default
              </label>
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={fileToLibrary}
                disabled={filing || !fileDraft.name.trim()}
                className="px-2.5 py-1 rounded bg-zinc-700 hover:bg-zinc-600 text-white text-xs font-medium transition-colors disabled:opacity-40"
              >
                {filing ? 'Saving…' : 'Save meeting point'}
              </button>
              <button
                type="button"
                onClick={() => setFileDraft(null)}
                disabled={filing}
                className="px-2.5 py-1 rounded text-xs text-zinc-400 hover:text-zinc-200 transition-colors disabled:opacity-40"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
        {pinnable.length > 0 && (
          <div className="sm:col-span-2 -mt-1 flex flex-wrap items-center gap-2 text-[11px] text-zinc-500">
            <span>Add {pinnable.length === 1 ? 'it' : 'them'} as a pin too?</span>
            {pinnable.map((u) => (
              <button
                key={u}
                type="button"
                disabled={busy}
                onClick={() => setDraftLinks((prev) => [...prev, { url: u, label: '' }])}
                title={u}
                className="inline-flex items-center gap-1 max-w-full rounded-full border border-teal-500/30 bg-teal-500/10 px-2 py-0.5 text-teal-300 hover:border-teal-400 hover:text-teal-100 transition-colors disabled:opacity-40"
              >
                <span aria-hidden className="shrink-0">+</span>
                <span className="truncate">{shortUrl(u)}</span>
              </button>
            ))}
          </div>
        )}
        <label className="block">
          <span className="block text-[11px] uppercase tracking-wide text-zinc-500 mb-1">Meeting time</span>
          <input
            value={time}
            onChange={(e) => setTime(e.target.value)}
            className="w-full bg-zinc-800 border border-zinc-700 rounded px-2 py-1.5 text-sm text-zinc-200 focus:outline-none focus:border-zinc-500"
          />
        </label>
      </div>
      <AttachmentFields
        instanceId={instanceId}
        links={draftLinks}
        setLinks={setDraftLinks}
        linkDraft={linkDraft}
        setLinkDraft={setLinkDraft}
        attachments={draftFiles}
        setAttachments={setDraftFiles}
        disabled={busy}
      />

      {/* Telling them is a tick and a button, not a message to write. The
          email says the plan for that day is set and links here; it never
          quoted the plan even when there was a box to type it in, because the
          block above is meant to be the only copy of it. */}
      <div className="pt-1 border-t border-zinc-800 space-y-2">
        <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-400 cursor-pointer">
          <input
            type="checkbox"
            checked={tell}
            onChange={(e) => setTell(e.target.checked)}
            className="accent-pr-red w-3 h-3"
          />
          Tell the course
        </label>

        {tell && (
          <div className="flex items-center gap-3 flex-wrap text-[11px] text-zinc-500">
            <span className="text-zinc-600">Who gets it</span>
            <Tick label="Students" on={toStudents} set={setToStudents} />
            <Tick label="Instructors" on={toInstructors} set={setToInstructors} />
            <span className="text-zinc-700">·</span>
            <Tick label="Copy me" on={copyMe} set={setCopyMe} />
            <span className="ml-auto">
              {reach === 0
                ? copyMe ? 'Nobody else to email — goes to you only.' : 'Nobody to email yet.'
                : `Emails ${reach === 1 ? '1 person' : `${reach} people`}${copyMe ? ' and you' : ''}: ${
                    moved ? 'the plan' : 'where and when'
                  }${draftDay ? ` for ${draftDay}` : ''} ${moved ? 'has changed' : 'is set'}.`}
            </span>
          </div>
        )}
      </div>

      {error && <p className="text-xs text-pr-red">{error}</p>}
      <div className="flex items-center gap-3 flex-wrap">
        <button
          onClick={() => submit(tell)}
          disabled={busy || (tell && ((reach === 0 && !copyMe) || (!toStudents && !toInstructors)))}
          className="px-3 py-1.5 rounded bg-pr-red hover:bg-pr-red-dark text-white text-sm font-medium transition-colors disabled:opacity-40"
        >
          {busy
            ? 'Working…'
            : !tell
              ? 'Save'
              : reach === 0
                // Copying yourself into an empty roster is a real send, and
                // "notify 0 people" reads like nothing happens.
                ? 'Save and copy me'
                : `Save and notify ${reach === 1 ? '1 person' : `${reach} people`}`}
        </button>

      </div>
    </div>
  )

  // The pin sits under the two boxes, not inside the prose: a URL typed into
  // the meeting point is unclickable text, and on a phone at 0855 what you
  // want is something to tap.
  const pins = <ChipRow links={shownLinks} files={files} />

  const readout = isSet ? (
    <div className="space-y-3">
    {editingPlace && shownMeetup && placeForm(shownMeetup)}
    <dl className="grid sm:grid-cols-2 gap-3">
      {shownPoint && !(editingPlace && shownMeetup) && (
        // Spans the row when it runs past a line: a paragraph set in a half
        // width column beside a single time is a column of two-word lines.
        <div className={`px-3 py-2 rounded-lg border border-zinc-800 bg-zinc-900 ${
          (directions?.length ?? 0) > 80 || directions?.includes('\n') ? 'sm:col-span-2' : ''
        }`}>
          <dt className="flex items-center justify-between gap-2 text-[11px] text-zinc-500">
            <span className="uppercase tracking-wide">Where</span>
            {canFileToLibrary && shownMeetup && editPlace(shownMeetup)}
          </dt>
          {resolved.name && <dd className="text-sm text-zinc-200 mt-0.5">{resolved.name}</dd>}
          {/* Typed over several lines, read back over several lines — and a
              URL typed into the middle of them is followed, not retyped. */}
          {directions && (
            <dd className={`text-sm mt-0.5 whitespace-pre-line ${resolved.name ? 'text-zinc-400' : 'text-zinc-200'}`}>
              <Linkified text={directions} />
            </dd>
          )}
          {/* Plain, to copy into whatever map you use; the pins below are
              the one tap into Google Maps. */}
          {resolved.coords && (
            <dd className="mt-0.5"><Coords value={resolved.coords} className="text-[11px]" /></dd>
          )}
          {placeWhy && <dd className="text-[11px] text-zinc-600 mt-0.5">{placeWhy}</dd>}
        </div>
      )}
      {(meetingTime || day) && (
        <div className="px-3 py-2 rounded-lg border border-zinc-800 bg-zinc-900">
          <dt className="text-[11px] uppercase tracking-wide text-zinc-500">When</dt>
          {/* Day above hour: on a course that runs five days, which morning
              this is about is the part that cannot be guessed from the hour. */}
          <dd className="text-sm text-zinc-200 mt-0.5">
            {day && <span className="block">{day}</span>}
            {meetingTime}
          </dd>
        </div>
      )}
      {/* Beside the place rather than instead of it: a note used to replace
          the meetup, so the gate code hid the pin it was about. */}
      {resolved.note && (
        <div className="sm:col-span-2 px-3 py-2 rounded-lg border border-zinc-800 bg-zinc-900">
          <dt className="text-[11px] uppercase tracking-wide text-zinc-500">Note</dt>
          <dd className="text-sm text-zinc-200 mt-0.5 whitespace-pre-line">
            <Linkified text={resolved.note} />
          </dd>
        </div>
      )}
    </dl>
    {pins}
    </div>
  ) : (
    canEdit && (
      <p className="text-xs text-zinc-600">Not set for this day.</p>
    )
  )

  // Once everyone has met, one line — the plan is still here to check, it just
  // stops being the first thing on the page for the rest of the week.
  if (!open && !editing) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="w-full flex items-center gap-2 px-3 py-2 rounded-lg border border-zinc-800 bg-zinc-900/60 text-left text-xs text-zinc-500 hover:text-zinc-200 hover:border-zinc-700 transition-colors"
      >
        <span aria-hidden className="text-zinc-600 shrink-0">▸</span>
        <span className="font-medium text-zinc-400 shrink-0 whitespace-nowrap">Meeting point</span>
        {isSet ? (
          <span className="truncate">
            {[meetingTime, shownPoint].filter(Boolean).join(' · ')}
          </span>
        ) : (
          <span>not set</span>
        )}
      </button>
    )
  }

  return (
    <div className="space-y-2">
      {!editing && (
        <button
          onClick={() => setOpen(false)}
          aria-expanded
          className="flex items-center gap-2 text-xs text-zinc-500 hover:text-zinc-200 transition-colors"
        >
          <span aria-hidden className="text-zinc-600 rotate-90">▸</span>
          <span className="font-medium text-zinc-400">Meeting point</span>
        </button>
      )}
      {editing ? fields : readout}

      {canEdit && !editing && (
        <div className="flex items-center gap-3 flex-wrap">
          {/* The way into the only editable thing in this block, so it looks
              like something you press. As bare grey text it read as a caption
              and sat at a different spot depending on how much was above it.

              There was a "Tell the course" beside it, for details filled in on
              the admin screen or saved here without telling anyone. It opened
              this same box with the same tick already on, so the two buttons
              were one button drawn twice — and two ways in invite the question
              of what the other one does. Telling them is the tick inside, and
              it is on every time this opens: a plan nobody has been told about
              is what this block exists to prevent, so the quiet save stays the
              one you have to ask for. */}
          <button
            onClick={() => { setResult(null); setTell(true); setEditingPlace(false); setEditing(true) }}
            className="inline-flex items-center gap-1.5 rounded border border-zinc-700 px-2 py-1 text-[11px] text-zinc-300 hover:text-white hover:border-zinc-500 transition-colors"
          >
            <svg
              aria-hidden
              xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24"
              fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"
            >
              {isSet ? (
                <>
                  <path d="M12 20h9" />
                  <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
                </>
              ) : (
                <>
                  <path d="M12 5v14" />
                  <path d="M5 12h14" />
                </>
              )}
            </svg>
            {isSet ? 'Edit meeting details' : 'Add meeting details'}
          </button>
          {result && <span className="text-[11px] text-zinc-500">{result}</span>}
          <ResendMissed
            retry={retry}
            resend={async (r) => {
              const sent = await announceMeetingDetails(instanceId, { ...lastSend.current, copyMe: r.copy, retry: r })
              return {
                message: sent.emailProblem ?? `Emailed the ${sent.sent === 1 ? 'one' : sent.sent} who missed it.`,
                retry: sent.retry,
              }
            }}
            onDone={(message, next) => { setResult(message); setRetry(next) }}
          />
          {error && <span className="text-[11px] text-pr-red">{error}</span>}
        </div>
      )}
    </div>
  )
}
