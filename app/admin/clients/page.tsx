import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { loadClientDesk } from '@/lib/client-desk'
import ClientTree from './ClientTree'

// The client list, edited in place. Doubles as the review of the first draft:
// each person ticks the clients they agree with, and the ticks are theirs.

export const metadata = { title: 'Clients' }

export default async function ClientsPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const admin = createAdminClient()
  const { data: profile } = await admin.from('profiles').select('role').eq('id', user.id).single()
  if (profile?.role !== 'admin') redirect('/dashboard')

  const desk = await loadClientDesk(admin)

  return (
    <main className="min-h-screen bg-zinc-950 text-white pt-16 md:pt-20">
      <div className="max-w-4xl mx-auto px-4 py-10">
        <h1 className="text-2xl font-bold mb-6">Clients</h1>
        <ClientTree
          rows={desk.rows}
          signoffs={desk.signoffs}
          me={user.id}
          courseCounts={desk.courseCounts}
          contactsByOwner={desk.contactsByOwner}
        />
      </div>
    </main>
  )
}
