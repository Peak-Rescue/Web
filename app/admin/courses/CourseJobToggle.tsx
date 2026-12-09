'use client'

import { useState, useTransition } from 'react'
import { setCourseJob } from './actions'
import InfoHint from '@/components/InfoHint'

// Work we are hired to do, or a course we teach. Only a custom booking is
// asked: a typed offering already answers it.
//
// 296 asked this once, on the new-course form, and never again — so a booking
// made as a course and later understood to be a job could only be corrected
// in SQL. Here rather than in the details form because it is its own write:
// the auto-saving form posts the fields it carries, and a stale copy of this
// one riding along with an unrelated edit is how a job quietly becomes a
// course again.
export default function CourseJobToggle({
  instanceId,
  job,
}: {
  instanceId: string
  job: boolean
}) {
  const [on, setOn] = useState(job)
  const [failed, setFailed] = useState<string | null>(null)
  const [pending, start] = useTransition()

  return (
    <div className="sm:col-span-2">
      <div className="flex items-center gap-2">
        <label className="flex items-center gap-2 text-xs text-zinc-400 cursor-pointer w-fit">
          <input
            type="checkbox"
            checked={on}
            disabled={pending}
            onChange={(e) => {
              const next = e.target.checked
              setOn(next)
              setFailed(null)
              start(async () => {
                try {
                  await setCourseJob(instanceId, next)
                } catch (err) {
                  // Put the box back where it was: the answer on screen has
                  // to be the answer in the database, especially this one.
                  setOn(!next)
                  setFailed(err instanceof Error ? err.message : 'Could not save that')
                }
              })
            }}
            className="accent-pr-red"
          />
          This is a job, not a course
        </label>
        <InfoHint text="A job is work we are hired to do rather than to teach — a standby shift, a set to keep safe. It has no students, curriculum or gear list, and it is quoted as a price for the work rather than a seat." />
      </div>
      {failed && <p className="text-xs text-pr-red mt-1">{failed}</p>}
    </div>
  )
}
