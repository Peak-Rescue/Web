import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { todayHere } from '@/lib/course-clock'
import { COURSE_STATUSES } from '@/lib/course-status'
import { canSeePnl } from '@/lib/pnl-access'
import { loadPnl } from '@/lib/pnl-data'
import { filtersFromQuery } from '@/lib/pnl'
import InfoHint from '@/components/InfoHint'
import PnlBoard from './PnlBoard'

export const metadata: Metadata = { title: 'Profit & Loss' }

// Every course's money on one page. Each number is read from the course it
// belongs to, and a fix made here is written back to that course's actuals.
export default async function PnlPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const admin = createAdminClient()
  const { data: profile } = await admin.from('profiles').select('role').eq('id', user.id).single()
  if (profile?.role !== 'admin') redirect('/dashboard')
  if (!canSeePnl(user.id, profile.role)) redirect('/admin')

  const today = todayHere()
  const [{ courses, loose }, query] = await Promise.all([loadPnl(admin, today), searchParams])

  return (
    <main className="min-h-screen bg-zinc-950 text-white pt-16 md:pt-20">
      <div className="max-w-5xl mx-auto px-4 py-10">
        <Link href="/admin" className="text-sm text-zinc-500 hover:text-zinc-300 transition-colors mb-6 inline-block">← Portal</Link>
        <h1 className="text-2xl font-bold mb-6 flex items-center gap-1">
          Profit &amp; Loss
          <InfoHint
            below
            text="What each course was invoiced, less the pay, expenses and costs in its actuals. Until it is invoiced the quote stands in, and until any cost is entered the COA does. Both are flagged, and any flagged line can be fixed or left out. Invoice status comes from the billing page. Salaries and overhead are not included."
          />
        </h1>
        <PnlBoard courses={courses} loose={loose} today={today} initial={filtersFromQuery(query, COURSE_STATUSES)} />
      </div>
    </main>
  )
}
