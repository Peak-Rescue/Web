import { type createAdminClient } from '@/lib/supabase/admin'
import { DEFAULT_PAYROLL_LOAD } from '@/lib/actuals'

/** The actuals row, made on first touch. Every write to a course's actuals
    goes through here, so a course that has never been reconciled carries no
    row at all — an empty row and no row would otherwise be two ways of saying
    nothing, and the year's totals would have to know the difference.

    The caller has already checked who is asking. */
export async function actualsRow(admin: ReturnType<typeof createAdminClient>, instanceId: string): Promise<string> {
  const { data: existing } = await admin
    .from('course_actuals')
    .select('id')
    .eq('instance_id', instanceId)
    .maybeSingle()
  if (existing) return existing.id as string

  // The payroll load is stamped on, not followed. The org-wide figure is
  // where a course starts; from here it is this course's own, so putting the
  // org number up next season cannot move a net that has already been read
  // and closed against. Re-adopting today's figure is one click in the panel.
  const { data: orgLoad } = await admin
    .from('org_settings')
    .select('value')
    .eq('key', 'payroll_load_pct')
    .maybeSingle()

  const { data, error } = await admin
    .from('course_actuals')
    .insert({
      instance_id: instanceId,
      payroll_load_pct: orgLoad ? Number(orgLoad.value) : DEFAULT_PAYROLL_LOAD,
    })
    .select('id')
    .single()
  if (error || !data) throw new Error(error?.message ?? 'Could not start the actuals for this course')
  return data.id as string
}
