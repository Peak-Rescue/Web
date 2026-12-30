// Every course's money, read in one go.
//
// loadActuals answers for one course in a dozen queries, which is right for a
// panel and a thousand round trips for a year. This reads each table once and
// deals the rows out, then hands them to the same rollUpActuals the panel
// uses, so a course cannot net one figure here and another on its own page.

import { type createAdminClient } from '@/lib/supabase/admin'
import {
  rollUpActuals, expenseLineLabel, payLineName, isOurOwnTime, DEFAULT_PAYROLL_LOAD,
  type ActualExpenseLine, type CostAccount, type PayLine, type TypedCostLine,
} from '@/lib/actuals'
import { pickBillableQuote, pickSeedCoa } from '@/lib/billing-handoff'
import { courseShortName } from '@/lib/courses'
import { coaPrice } from '@/lib/estimates'
import { fmtMoney, round2 } from '@/lib/expenses'
import { costUnitPrice, netUnitPrice } from '@/lib/gear-orders'
import {
  billedTotal, forecastCosts, hasRun, pnlKind, repeatedExpenses,
  type PnlCourse, type PnlGroup, type PnlLine,
} from '@/lib/pnl'

type Admin = ReturnType<typeof createAdminClient>
type Row = Record<string, unknown>

/** Expense money no course can claim, by the day it was spent. */
export type LooseExpense = { date: string; amount: number; overhead: boolean; label: string; person: string | null }

const PAGE = 1000

/** The whole table. PostgREST stops at a thousand rows without saying so, and
    a total missing its tail looks exactly like a total. A failed read throws
    for the same reason. */
async function all(admin: Admin, table: string, columns: string): Promise<Row[]> {
  const out: Row[] = []
  for (let at = 0; ; at += PAGE) {
    const { data, error } = await admin.from(table).select(columns).order('id').range(at, at + PAGE - 1)
    if (error) throw new Error(`P&L could not read ${table}: ${error.message}`)
    const rows = (data ?? []) as unknown as Row[]
    out.push(...rows)
    if (rows.length < PAGE) return out
  }
}

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v))
const str = (v: unknown) => (v as string | null) ?? null

function dealt(rows: Row[], key: string): Map<string, Row[]> {
  const out = new Map<string, Row[]>()
  for (const r of rows) {
    const id = r[key] as string | null
    if (!id) continue
    const list = out.get(id)
    if (list) list.push(r)
    else out.set(id, [r])
  }
  return out
}

export async function loadPnl(admin: Admin, today: string): Promise<{ courses: PnlCourse[]; loose: LooseExpense[] }> {
  const [
    instances, actuals, accountRows, payRows, costRows, cardRows, expenseRows, overrideRes, orgRes,
    profiles, roster, clients, quotes, estimates, requests, rates, orders,
  ] = await Promise.all([
    all(admin, 'course_instances', 'id, ref_number, course_type, course_category, custom_title, client_id, client_name, status, starts_at, ends_at, internal, all_staff, billing_quote_id'),
    all(admin, 'course_actuals', 'id, instance_id, invoiced, payroll_load_pct'),
    all(admin, 'cost_accounts', 'id, label, categories, sort_order, active'),
    all(admin, 'course_pay_items', 'id, instance_id, instructor_id, profile_id, description, amount'),
    all(admin, 'course_cost_items', 'id, instance_id, account_id, description, amount'),
    all(admin, 'card_charges', 'id, instance_id, account_id, description, amount, cardholder'),
    all(admin, 'expense_items', 'id, instance_id, non_course, category, amount, start_date, description, details, paid_by, report_id, expense_reports!inner(status, default_instance_id, profiles(first_name, last_name))'),
    admin.from('expense_item_accounts').select('expense_item_id, account_id').limit(PAGE),
    admin.from('org_settings').select('key, value'),
    all(admin, 'profiles', 'id, first_name, last_name'),
    all(admin, 'instance_instructors', 'id, instance_id, instructors(id, name, paid_for_days)'),
    all(admin, 'clients', 'id, parent_id, name, is_group'),
    all(admin, 'course_quotes', 'id, instance_id, estimate_id, quote_seq, status, total, archived_at'),
    all(admin, 'course_estimates', 'id, instance_id, title, margin, price_override, archived_at, created_at, estimate_items(label, qty, rate, rate_id)'),
    all(admin, 'invoice_requests', 'id, instance_id, status, amount, quote_number'),
    all(admin, 'pricing_rates', 'id, own_time'),
    all(admin, 'gear_orders', 'id, for_instance_id, status, title, discount_percent, cost_percent, gear_order_lines(qty_wanted, qty_offered, removed, unit_price, discount_percent, cost_percent)'),
  ])
  if (overrideRes.error || orgRes.error) throw new Error('P&L could not read the expense filing or org settings')

  const accounts: CostAccount[] = accountRows
    .filter((a) => a.active)
    .map((a) => ({
      id: a.id as string,
      label: a.label as string,
      categories: (a.categories as string[] | null) ?? [],
      sort_order: a.sort_order as number,
    }))
  const overrides = new Map((overrideRes.data ?? []).map((r) => [r.expense_item_id as string, r.account_id as string]))
  const orgLoad = num((orgRes.data ?? []).find((o) => o.key === 'payroll_load_pct')?.value) ?? DEFAULT_PAYROLL_LOAD
  const ownTime = new Set(rates.filter((r) => r.own_time).map((r) => r.id as string))

  const names: Record<string, string> = Object.fromEntries(
    profiles.map((p) => [p.id as string, [p.first_name, p.last_name].filter(Boolean).join(' ') || 'Unknown'])
  )
  type Person = { id: string; name: string; paid_for_days: boolean | null } | null
  for (const r of roster) {
    const p = r.instructors as Person
    if (p) names[p.id] = p.name
  }

  const clientById = new Map(clients.map((c) => [c.id as string, c]))
  const sectorOf = (clientId: string | null): string | null => {
    let sector: string | null = null
    for (let c = clientId ? clientById.get(clientId) : undefined; c; c = c.parent_id ? clientById.get(c.parent_id as string) : undefined) {
      if (c.is_group) sector = c.name as string
    }
    return sector
  }

  // An expense line belongs to the course it names, else its report's.
  type Report = { status: string; default_instance_id: string | null; profiles: { first_name: string | null; last_name: string | null } | null }
  const expensesByCourse = new Map<string, ActualExpenseLine[]>()
  const loose: LooseExpense[] = []
  for (const r of expenseRows) {
    const report = r.expense_reports as Report
    const person = [report.profiles?.first_name, report.profiles?.last_name].filter(Boolean).join(' ') || null
    const line: ActualExpenseLine = {
      id: r.id as string,
      category: r.category as string,
      amount: Number(r.amount),
      start_date: r.start_date as string,
      description: str(r.description),
      details: str(r.details),
      paid_by: r.paid_by as 'personal' | 'company_card',
      submitted: report.status === 'submitted',
      personName: person,
      reportId: r.report_id as string,
    }
    const course = str(r.instance_id) ?? (r.non_course ? null : report.default_instance_id)
    if (course) expensesByCourse.set(course, [...(expensesByCourse.get(course) ?? []), line])
    else if (line.submitted) {
      loose.push({ date: line.start_date, amount: line.amount, overhead: Boolean(r.non_course), label: expenseLineLabel(line), person })
    }
  }

  const actualsBy = new Map(actuals.map((a) => [a.instance_id as string, a]))
  const payBy = dealt(payRows, 'instance_id')
  const costBy = dealt(costRows, 'instance_id')
  const cardBy = dealt(cardRows, 'instance_id')
  const rosterBy = dealt(roster, 'instance_id')
  const quotesBy = dealt(quotes, 'instance_id')
  const coasBy = dealt(estimates, 'instance_id')
  const requestsBy = dealt(requests, 'instance_id')
  const ordersBy = dealt(orders, 'for_instance_id')

  const courses = instances
    // Sessions everyone is asked to are meetings, not work.
    .filter((c) => !c.all_staff)
    .map((c): PnlCourse => {
      const id = c.id as string
      const flags: string[] = []
      const when = { status: c.status as string, startsAt: str(c.starts_at), endsAt: str(c.ends_at) }
      const ran = hasRun(when, today)
      const sector = sectorOf(str(c.client_id))
      const kind = pnlKind({ internal: c.internal as boolean | null, category: str(c.course_category), sector })

      // ── What the books hold ──
      const book = actualsBy.get(id)
      const expenseLines = expensesByCourse.get(id) ?? []
      const payLines: PayLine[] = (payBy.get(id) ?? []).map((l) => ({
        id: l.id as string,
        instructor_id: str(l.instructor_id),
        profile_id: str(l.profile_id),
        description: str(l.description),
        amount: Number(l.amount),
      }))
      const typedLines: TypedCostLine[] = [...(costBy.get(id) ?? []), ...(cardBy.get(id) ?? [])].map((l) => ({
        id: l.id as string,
        account_id: str(l.account_id),
        description: str(l.description),
        amount: Number(l.amount),
        cardholder: str(l.cardholder),
      }))
      const invoiced = num(book?.invoiced)
      const rolled = rollUpActuals({
        accounts,
        expenseLines,
        expenseAccountOverrides: overrides,
        typedLines,
        payLines,
        payrollLoadPct: num(book?.payroll_load_pct) ?? orgLoad,
        invoiced: invoiced ?? 0,
      })
      const expenseLine = (l: ActualExpenseLine): PnlLine => ({ label: expenseLineLabel(l), note: l.personName, amount: l.amount })
      const typedLine = (l: TypedCostLine): PnlLine => ({ label: l.description?.trim() || 'Cost', note: l.cardholder ?? null, amount: l.amount })
      const booked: PnlGroup[] = rolled.accounts
        .filter((a) => a.total !== 0)
        .map((a) => ({ label: a.account.label, total: a.total, lines: [...a.typedLines.map(typedLine), ...a.expenseLines.map(expenseLine)] }))
      if (rolled.unfiled.amount !== 0) {
        booked.push({
          label: 'No category',
          total: rolled.unfiled.amount,
          lines: [
            ...typedLines.filter((l) => !accounts.some((a) => a.id === l.account_id)).map(typedLine),
            ...rolled.unfiled.lines.map(expenseLine),
          ],
        })
      }
      if (rolled.instructorPay !== 0) {
        const byPerson = new Map<string, number>()
        for (const l of payLines) {
          const who = payLineName(l, names) ?? l.description ?? 'Crew'
          byPerson.set(who, (byPerson.get(who) ?? 0) + l.amount)
        }
        booked.unshift({
          label: 'Instructor pay',
          total: rolled.instructorPay,
          lines: [
            ...[...byPerson].map(([label, amount]) => ({ label, note: null, amount: round2(amount) })),
            { label: 'Payroll load', note: null, amount: rolled.payrollLoad },
          ],
        })
      }

      // ── What it was priced at ──
      const quoteRows = (quotesBy.get(id) ?? [])
        .map((q) => ({
          id: q.id as string,
          estimate_id: str(q.estimate_id),
          quote_seq: q.quote_seq as number,
          status: q.status as string,
          total: Number(q.total ?? 0),
          archived_at: str(q.archived_at),
        }))
        .sort((a, b) => b.quote_seq - a.quote_seq)
      const quote = pickBillableQuote(quoteRows, str(c.billing_quote_id))
      const coas = (coasBy.get(id) ?? [])
        .filter((e) => !e.archived_at)
        .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
        .map((e) => ({
          id: e.id as string,
          title: e.title as string,
          margin: num(e.margin),
          price_override: num(e.price_override),
          items: ((e.estimate_items ?? []) as Row[]).map((i) => ({
            label: i.label as string,
            qty: num(i.qty),
            rate: Number(i.rate),
            rate_id: str(i.rate_id),
          })),
        }))
      const coa = pickSeedCoa(coas, quote?.estimate_id, quoteRows[0]?.estimate_id)
      const coaTotal = coa ? coaPrice(coa) : 0
      const billed = billedTotal(
        (requestsBy.get(id) ?? []).map((r) => ({ status: r.status as string, amount: Number(r.amount ?? 0), quote_number: str(r.quote_number) }))
      )

      // Before a course runs, the invoiced box is somebody's note and the
      // newest quote is the live price. Afterwards it is the other way round.
      type Money = { amount: number; from: string }
      const typed: Money | null = invoiced !== null && invoiced > 0 ? { amount: invoiced, from: 'Invoiced, from actuals' } : null
      const sent: Money | null = billed.total > 0 ? { amount: billed.total, from: 'Sent to Harken' } : null
      const quoted: Money | null = quote ? { amount: quote.total, from: `Quote ${quote.quote_seq}, ${quote.status}` } : null
      const priced: Money | null = coaTotal > 0 && coa ? { amount: coaTotal, from: `${coa.title}, not quoted` } : null
      const money = (ran ? [typed, sent, quoted, priced] : [sent, quoted, typed, priced]).find(Boolean) ?? { amount: 0, from: 'No price yet' }

      if (billed.repeated) flags.push('Sent to Harken twice for the same amount. Counted once.')
      if (!ran && typed && round2(typed.amount) !== round2(money.amount)) {
        flags.push(`The actuals say ${fmtMoney(typed.amount)} invoiced.`)
      }
      const twice = repeatedExpenses(expenseLines.filter((l) => l.submitted))
      if (twice.total > 0) {
        flags.push(`${fmtMoney(twice.total)} may be claimed twice, on two of ${twice.people.join(' and ')}’s expense reports.`)
      }
      if (rolled.pending.amount > 0) flags.push(`${fmtMoney(rolled.pending.amount)} in draft expense reports, not counted.`)

      const base = {
        id, ref: c.ref_number as number,
        name: courseShortName(c.course_type as string, str(c.custom_title)),
        client: str(c.client_name)?.trim() || null,
        sector, kind, ...when,
        revenue: round2(money.amount), revenueFrom: money.from,
      }

      if (ran) {
        const crew = (rosterBy.get(id) ?? []).map((r) => r.instructors as Person).filter((p) => p !== null)
        const payExpected = crew.length === 0 || crew.some((p) => p.paid_for_days !== false)
        const missing: string[] = []
        // Internal work never bills, so an empty invoice there is finished.
        if (kind !== 'internal') {
          if (!typed && !sent) missing.push('invoice')
          if (rolled.payTotal === 0 && payExpected) missing.push('instructor pay')
        }
        if (missing.length) flags.unshift(`Missing ${missing.join(' and ')}.`)
        return {
          ...base,
          revenue: kind === 'internal' && !typed && !sent ? 0 : base.revenue,
          revenueFrom: kind === 'internal' && !typed && !sent ? 'Internal' : base.revenueFrom,
          basis: missing.length && when.status !== 'cancelled' ? 'unfinished' : 'actual',
          costs: rolled.costsTotal,
          net: round2((kind === 'internal' && !typed && !sent ? 0 : base.revenue) - rolled.costsTotal),
          groups: booked, booked: [], flags,
        }
      }

      // ── What it should cost ──
      const planned: PnlLine[] = (coa?.items ?? [])
        .map((i) => ({ label: i.label, note: i.qty === null ? 'no quantity' : `${i.qty} × ${fmtMoney(i.rate)}`, amount: round2((i.qty ?? 0) * i.rate) }))
      const isCrew = (coa?.items ?? []).map((i) => isOurOwnTime(i, ownTime))
      const crewLines = planned.filter((_, n) => isCrew[n])
      const otherLines = planned.filter((_, n) => !isCrew[n])

      // Kit priced for the course. The price already includes it, so its cost
      // has to be here too. At our cost where that is known, else theirs.
      let atRetail = false
      for (const o of ordersBy.get(id) ?? []) {
        if (o.status === 'draft') continue
        let total = 0
        for (const l of (o.gear_order_lines ?? []) as Row[]) {
          const qty = num(l.qty_wanted) ?? num(l.qty_offered) ?? 0
          const price = num(l.unit_price)
          if (l.removed || qty <= 0 || price === null) continue
          const ours = costUnitPrice(price, num(l.cost_percent), num(o.cost_percent))
          if (ours === null) atRetail = true
          total += qty * (ours ?? netUnitPrice(price, num(l.discount_percent), num(o.discount_percent)))
        }
        if (total > 0) otherLines.push({ label: str(o.title) ?? 'Gear order', note: 'gear order', amount: round2(total) })
      }
      if (atRetail) flags.push('Client gear is counted at the price they were quoted. Our cost is not entered.')

      const sum = (ls: PnlLine[]) => round2(ls.reduce((s, l) => s + l.amount, 0))
      const cost = forecastCosts({
        plannedCrew: sum(crewLines),
        plannedOther: sum(otherLines),
        bookedCrew: rolled.instructorPay,
        bookedOther: round2(rolled.costsTotal - rolled.instructorPay),
      })
      if (coas.length > 1 && coa) flags.push(`${coas.length} COAs. Costs use ${coa.title}.`)
      if (quote && quote.status !== 'accepted' && !sent) flags.push('Price not accepted yet.')

      const missing = [money.amount > 0 ? null : 'price', cost.total > 0 ? null : 'COA'].filter(Boolean)
      if (missing.length && kind !== 'internal') flags.unshift(`Missing ${missing.join(' and ')}.`)

      const groups: PnlGroup[] = []
      const push = (label: string, total: number, lines: PnlLine[]) => {
        if (total === 0) return
        const over = round2(total - sum(lines))
        groups.push({ label, total, lines: over > 0 ? [...lines, { label: 'Booked over plan', note: null, amount: over }] : lines })
      }
      push('Crew, planned', cost.crew, crewLines)
      push('Everything else, planned', cost.other, otherLines)
      return {
        ...base,
        basis: missing.length && kind !== 'internal' && when.status !== 'cancelled' ? 'unfinished' : 'forecast',
        costs: cost.total,
        net: round2(base.revenue - cost.total),
        groups, booked, flags,
      }
    })
    .sort((a, b) => (a.startsAt ?? 'z').localeCompare(b.startsAt ?? 'z') || a.ref - b.ref)

  return { courses, loose }
}
