'use server'

import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { sendKitGapEmails } from '@/lib/notifications'

async function requireAdmin() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Not authenticated')

  const { data: profile } = await createAdminClient()
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .single()

  if (profile?.role !== 'admin') throw new Error('Admins only')
}

/** Asks everybody with a blank size or address to fill it in. Admins only:
    this writes to the whole crew at once, and the dedupe claim inside
    sendKitGapEmails is a backstop against a double-click, not a licence to
    hand the button to everyone. */
export async function sendKitGapEmailsAction(): Promise<{ sent: number; skipped: number; failed: number }> {
  await requireAdmin()
  return sendKitGapEmails(createAdminClient())
}
