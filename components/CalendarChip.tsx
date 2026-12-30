'use client'

import Link from 'next/link'
import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { CalendarCourse } from './CourseCalendar'
import { CATEGORY_STYLE, isOurs, sectorOf } from '@/lib/calendar-colors'
import { courseRef } from '@/lib/course-search'
import InterestCard from './InterestCard'

// Calendar event bar with a styled hover tooltip replacing the native title
// popup (whose ~1s delay is browser-controlled). Rendered through a portal so
// the calendar grid's overflow clipping can't cut it off.

const SHOW_DELAY_MS = 150

function fmtRange(s: string, e: string): string {
  const d = (v: string) => new Date(v + 'T00:00:00')
  const md = { month: 'short', day: 'numeric' } as const
  const year = d(e).toLocaleDateString('en-US', { year: 'numeric' })
  if (s === e) return `${d(s).toLocaleDateString('en-US', md)}, ${year}`
  const sameMonth = s.slice(0, 7) === e.slice(0, 7)
  const end = sameMonth ? Number(e.slice(8)) : d(e).toLocaleDateString('en-US', md)
  return `${d(s).toLocaleDateString('en-US', md)} – ${end}, ${year}`
}

export default function CalendarChip({
  course,
  className,
  style,
}: {
  course: CalendarCourse
  className: string
  style?: React.CSSProperties
}) {
  // Anchored to the bar (above it, at the cursor's x), flipping below when
  // the bar sits too close to the viewport top for the panel to fit.
  const [tip, setTip] = useState<{ x: number; y: number; below: boolean } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [card, setCard] = useState<{ x: number; y: number } | null>(null)

  const onEnter = (e: React.MouseEvent) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const x = Math.min(Math.max(e.clientX, 110), window.innerWidth - 110)
    const below = rect.top < 140
    const y = below ? rect.bottom : rect.top
    timer.current = setTimeout(() => setTip({ x, y, below }), SHOW_DELAY_MS)
  }
  const onLeave = () => {
    if (timer.current) clearTimeout(timer.current)
    setTip(null)
  }

  const chipProps = {
    style,
    className,
    onMouseEnter: onEnter,
    onMouseLeave: onLeave,
    // The tooltip replaces the native one — no title attribute.
  }

  const sector = sectorOf(course)
  const ours = isOurs(course)
  const tooltip =
    tip &&
    createPortal(
      <div
        className={`fixed z-50 pointer-events-none -translate-x-1/2 ${
          tip.below ? 'pt-1.5' : '-translate-y-full pb-1.5'
        }`}
        style={{ left: tip.x, top: tip.y }}
      >
        <div className="bg-zinc-900 border border-zinc-700 rounded-lg shadow-xl px-3 py-2 text-xs w-max max-w-64 text-left">
          {course.refNumber !== undefined && (
            <p className="font-mono text-zinc-400">{courseRef(course.refNumber)}</p>
          )}
          <p className="font-semibold text-white leading-snug">{course.name ?? course.label}</p>
          <p className="text-zinc-400 mt-0.5">
            {fmtRange(course.starts_at, course.ends_at)}
            {course.time && ` · ${course.time} MT`}
          </p>
          {course.client && <p className="text-zinc-300 mt-1">{course.client}</p>}
          {course.location && <p className="text-zinc-400">{course.location}</p>}
          {(course.crew?.length ?? 0) > 0 && (
            <p className="text-zinc-400 mt-1">Instructors: {course.crew!.join(', ')}</p>
          )}
          <p className="flex items-center gap-1.5 text-zinc-500 mt-1.5">
            <span className={`w-2 h-2 rounded-full ${CATEGORY_STYLE[sector].bar}`} />
            {sector === 'military' ? 'Military' : 'Civilian'}
            {/* Its sector and whether it earns are both true of the same
                course, so the tooltip reads them out as two facts. */}
            {ours && <span>· Internal</span>}
            <span className="capitalize">· {course.status}</span>
          </p>
          {course.internal && course.rsvp === undefined && (
            <p className="text-zinc-500 mt-0.5">No students</p>
          )}
          {course.noClass && <p className="text-amber-300 mt-1">No class yet — nobody has signed up to teach</p>}
          {course.rsvp !== undefined && (
            <p className="text-zinc-300 mt-1">
              {course.rsvp === true ? 'You’re going' : course.rsvp === false ? 'You can’t make it' : 'You haven’t answered yet'}
            </p>
          )}
          {!course.href && course.joinHref && (
            <p className="text-zinc-300 mt-1.5">Click to join the video call</p>
          )}
        </div>
      </div>,
      document.body
    )

  // Your answer, as one character at the front of the bar: enough to scan a
  // month for the weeks you have not answered, without a control in a strip
  // a few pixels tall that is also a link.
  const said = course.rsvp ?? course.interest?.answer
  const answer = said === true ? '✓ ' : said === false ? '✗ ' : ''
  const label = `${answer}${course.label}${course.noClass ? ' · no class yet' : ''}`

  // A course this instructor could work: the bar opens a card rather than
  // going anywhere, because the course page is not theirs to open. A dot says
  // it is still looking for crew and they have not said anything yet.
  if (course.interest && !course.href) {
    const open = course.interest.needsCrew && course.interest.answer === null
    return (
      <>
        <button
          type="button"
          {...chipProps}
          className={`${className} text-left cursor-pointer`}
          onClick={(e) => {
            onLeave()
            const r = e.currentTarget.getBoundingClientRect()
            setCard({ x: Math.min(Math.max(r.left, 8), window.innerWidth - 296), y: r.bottom + 4 })
          }}
        >
          {open && <span className="inline-block w-1.5 h-1.5 rounded-full bg-amber-300 mr-1 align-middle" />}
          {label}
          {tooltip}
        </button>
        {card && createPortal(
          <InterestCard course={course} at={card} onClose={() => setCard(null)} when={fmtRange(course.starts_at, course.ends_at)} />,
          document.body
        )}
      </>
    )
  }

  return course.href ? (
    <Link key={course.id} href={course.href} {...chipProps}>
      {label}
      {tooltip}
    </Link>
  ) : course.joinHref ? (
    <a key={course.id} href={course.joinHref} target="_blank" rel="noopener noreferrer" {...chipProps}>
      {label}
      {tooltip}
    </a>
  ) : (
    <span key={course.id} {...chipProps}>
      {label}
      {tooltip}
    </span>
  )
}
