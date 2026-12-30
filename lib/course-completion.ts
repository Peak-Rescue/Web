import { type createAdminClient } from '@/lib/supabase/admin'
import { todayHere } from '@/lib/course-clock'

/** Which courses have run: the last day is behind us, or the only day for one
    that never got an end date. Its last day is still a day it is running. */
export const lastDayBefore = (today: string) =>
  `ends_at.lt.${today},and(ends_at.is.null,starts_at.lt.${today})`

/** Moves every confirmed course that has run on to completed. Only confirmed
    ones: a tentative course whose dates went by never happened as far as we
    know, and saying it did would put it in the year's numbers.

    Quiet on purpose. Nobody is emailed that a course is over, and its calendar
    event reads the same either way, so there is nothing to sync. Running it
    twice changes nothing. */
export async function completePastCourses(
  admin: ReturnType<typeof createAdminClient>,
  today: string = todayHere()
): Promise<{ completed: number }> {
  const { data, error } = await admin
    .from('course_instances')
    .update({ status: 'completed' })
    .eq('status', 'confirmed')
    .or(lastDayBefore(today))
    .select('id')
  if (error) throw new Error(`Could not complete past courses: ${error.message}`)
  return { completed: data.length }
}
