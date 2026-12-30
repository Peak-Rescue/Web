'use server'

import { revalidatePath } from 'next/cache'
import { requireAdminUser } from '@/lib/course-access'
import { actualsRow } from '@/lib/actuals-row'
import { canSeePnl } from '@/lib/pnl-access'
import { parseMoney } from '@/lib/billing'

// Putting right what the page flags. Each of these writes to the course's own
// actuals, the same rows its pricing page edits, so there is one set of books
// and this is another way in to it.
//
// Errors come back as words rather than thrown: a thrown message is replaced
// in production, and "that is not an amount" is the useful part.

type Result = { error: string | null }

async function reader() {
  const { user, admin } = await requireAdminUser()
  if (!canSeePnl(user.id, 'admin')) throw new Error('Not authorized')
  return { user, admin }
}

function done(instanceId: string): Result {
  revalidatePath('/admin/pnl')
  revalidatePath(`/portal/${instanceId}`)
  revalidatePath('/admin/courses')
  return { error: null }
}

const amountFrom = (raw: string) => {
  const n = raw.trim() ? parseMoney(raw) : null
  return n && n > 0 ? n : null
}
const BAD_AMOUNT: Result = { error: 'Enter an amount above zero.' }

export async function enterInvoiced(instanceId: string, raw: string): Promise<Result> {
  const { admin } = await reader()
  const amount = amountFrom(raw)
  if (amount === null) return BAD_AMOUNT
  await actualsRow(admin, instanceId)
  const { error } = await admin.from('course_actuals').update({ invoiced: amount }).eq('instance_id', instanceId)
  return error ? { error: error.message } : done(instanceId)
}

export async function addCost(instanceId: string, description: string, accountId: string | null, raw: string): Promise<Result> {
  const { admin } = await reader()
  const amount = amountFrom(raw)
  if (amount === null) return BAD_AMOUNT
  await actualsRow(admin, instanceId)
  const { error } = await admin
    .from('course_cost_items')
    .insert({ instance_id: instanceId, account_id: accountId, description: description.trim().slice(0, 200), amount })
  return error ? { error: error.message } : done(instanceId)
}

export async function correctCost(instanceId: string, itemId: string, raw: string): Promise<Result> {
  const { admin } = await reader()
  const amount = amountFrom(raw)
  if (amount === null) return BAD_AMOUNT
  const { data, error } = await admin
    .from('course_cost_items').update({ amount }).eq('id', itemId).eq('instance_id', instanceId).select('id')
  if (error) return { error: error.message }
  return data.length ? done(instanceId) : { error: 'That cost line is gone. Reload the page.' }
}

export async function dismissFlag(instanceId: string, key: string): Promise<Result> {
  const { user, admin } = await reader()
  const { error } = await admin
    .from('pnl_flag_dismissals')
    .upsert({ instance_id: instanceId, flag_key: key, dismissed_by: user.id }, { onConflict: 'instance_id,flag_key' })
  return error ? { error: error.message } : done(instanceId)
}

export async function restoreFlag(instanceId: string, key: string): Promise<Result> {
  const { admin } = await reader()
  const { error } = await admin.from('pnl_flag_dismissals').delete().eq('instance_id', instanceId).eq('flag_key', key)
  return error ? { error: error.message } : done(instanceId)
}
