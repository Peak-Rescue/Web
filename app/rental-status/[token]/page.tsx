import { notFound } from 'next/navigation'
import { createAdminClient } from '@/lib/supabase/admin'
import { courseNameOf, loadRentalStatus } from '@/lib/rental-sizes'
import { fmtDateRange } from '@/lib/expenses'
import { HOME_ZONE, todayHere } from '@/lib/course-clock'
import KeepFresh from './KeepFresh'

// Who has sent their rental sizes in, for the organizer doing the chasing.
//
// Unauthenticated: the token is the whole of the gate. That is why it carries
// names and a yes or no, and never a measurement — loadRentalStatus does not
// even read them.

export const metadata = { title: 'Ski rental sizes', robots: { index: false, follow: false } }

export default async function RentalStatusPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(token)) notFound()

  const admin = createAdminClient()
  const { data: inst, error } = await admin
    .from('course_instances')
    .select('id, course_type, custom_title, starts_at, ends_at, asks_rental_sizes')
    .eq('rental_status_token', token)
    .maybeSingle()
  if (error) throw new Error('Could not load the rental status.')
  if (!inst || !inst.asks_rental_sizes) notFound()

  // Nobody is chasing sizes a week after the skis went back.
  const end = (inst.ends_at ?? inst.starts_at) as string | null
  if (end) {
    const dies = new Date(`${end.slice(0, 10)}T00:00:00Z`)
    dies.setUTCDate(dies.getUTCDate() + 7)
    if (todayHere() > dies.toISOString().slice(0, 10)) notFound()
  }

  const people = await loadRentalStatus(admin, inst.id as string)
  const missing = people.filter((p) => !p.isIn)
  const done = people.filter((p) => p.isIn)
  const day = (iso: string) =>
    new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: HOME_ZONE })

  return (
    <div className="min-h-screen bg-zinc-950 text-white pt-16 md:pt-20">
      <KeepFresh />
      <div className="max-w-xl mx-auto px-4 py-12">
        <p className="text-xs uppercase tracking-[0.2em] text-pr-red mb-2">Ski rental sizes</p>
        <h1 className="text-2xl md:text-3xl font-bold">{courseNameOf(inst)}</h1>
        {inst.starts_at && (
          <p className="text-sm text-zinc-400 mt-1">{fmtDateRange(inst.starts_at, inst.ends_at)}</p>
        )}
        <p className="text-xl font-semibold mt-8">{done.length} of {people.length} in</p>
        <p className="text-xs text-zinc-500 mt-1">
          Updates by itself. Only lists people who have joined the course in the portal.
        </p>

        {missing.length > 0 && (
          <section className="mt-8">
            <h2 className="text-sm font-medium text-amber-300 mb-2">Not in yet ({missing.length})</h2>
            <ul className="divide-y divide-zinc-800 border border-zinc-800 rounded-lg bg-zinc-900">
              {missing.map((p) => (
                <li key={p.enrollmentId} className="flex items-baseline justify-between gap-3 px-4 py-3">
                  <span className="text-sm">{p.name}</span>
                  <span className="shrink-0 text-xs text-zinc-500">
                    {p.lastAskedAt ? `emailed ${day(p.lastAskedAt)}` : 'not emailed yet'}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {done.length > 0 && (
          <section className="mt-8">
            <h2 className="text-sm font-medium text-green-400 mb-2">In ({done.length})</h2>
            <ul className="divide-y divide-zinc-800 border border-zinc-800 rounded-lg bg-zinc-900">
              {done.map((p) => (
                <li key={p.enrollmentId} className="px-4 py-3 text-sm text-zinc-300">{p.name}</li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  )
}
