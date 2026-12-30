import { NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { completePastCourses } from '@/lib/course-completion'
import { runCalendarDriftSweep, runCertSweep, runHoursReminders, runMeetingReminders } from '@/lib/notifications'

// Daily sweep, hit by the scheduled GitHub Action (see
// .github/workflows/reminder-emails.yml): medical-cert gaps, ADP hours
// reminders, the day-before reminder for an internal meeting, and the Google
// Calendar mirror check, which repairs any course
// event that has drifted and emails the admins about what it had to fix. It
// also moves confirmed courses on to completed once their last day has passed.
// Every job dedupes via notification_log, so extra invocations are harmless.
export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const admin = createAdminClient()
  // On its own, so a failure here cannot cost anybody their reminder.
  const courses = await completePastCourses(admin).catch((e: unknown) => {
    console.error(e)
    return { completed: null }
  })
  if (courses.completed) {
    revalidatePath('/admin/courses')
    revalidatePath('/admin')
  }
  const [certs, hours, calendar, meetings] = await Promise.all([
    runCertSweep(admin),
    runHoursReminders(admin),
    runCalendarDriftSweep(admin),
    runMeetingReminders(admin),
  ])
  return NextResponse.json({ certs, hours, calendar, meetings, courses })
}
