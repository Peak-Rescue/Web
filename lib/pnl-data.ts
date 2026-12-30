// Every course's money, read in one go.
//
// loadActuals answers for one course in a dozen queries, which is right for a
// panel and a thousand round trips for a year. This reads each table once and
// deals the rows out, then hands them to the same rollUpActuals the panel
// uses, so a course cannot net one figure here and another on its own page.

import { type createAdminClient } from '@/lib/supabase/admin'
import {
  rollUpActuals, expenseLineLabel, payLineName, DEFAULT_PAYROLL_LOAD,
  type ActualExpenseLine, type CostAccount, type PayLine, type TypedCostLine,
} from '@/lib/actuals'
import { pickBillableQuote, pickSeedCoa } from '@/lib/billing-handoff'
import { courseShortName, dayShift } from '@/lib/courses'
import { fmtMoney, round2 } from '@/lib/expenses'
import { orderProfit, orderTotal } from '@/lib/gear-orders'
import {
  billedTotal, chosenCoas, gearCost, hasRun, invoiceState, missingCosts, pnlKind, repeatedExpenses, settleFlags,
  type PnlCourse, type PnlFlag, type PnlGroup, type PnlLine,
} from '@/lib/pnl'

type Admin = ReturnType<typeof createAdminClient>
type Row = Record<string, unknown>

/** Expense money no course can claim, by the day it was spent. */
export type LooseExpense = { date: string; amount: number; overhead: boolean; label: string; person: string | null }

const PAGE = 1000

/** How close a course has to be before missing travel is worth asking about.
    Nobody has booked June's flights in January. */
const ASK_DAYS_AHEAD = 14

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
    profiles, roster, clients, quotes, estimates, requests, orders, dismissals,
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
    all(admin, 'course_quotes', 'id, instance_id, estimate_id, quote_seq, status, total, options, archived_at'),
    all(admin, 'course_estimates', 'id, instance_id, title, archived_at, created_at, estimate_items(label, qty, rate)'),
    all(admin, 'invoice_requests', 'id, instance_id, status, amount, quote_number'),
    all(admin, 'gear_orders', 'id, for_instance_id, status, title, discount_percent, cost_percent, gear_order_lines(qty_wanted, qty_offered, removed, unit_price, discount_percent, cost_percent)'),
    admin.from('pnl_flag_dismissals').select('instance_id, flag_key').limit(PAGE),
  ])
  if (overrideRes.error || orgRes.error || dismissals.error) {
    throw new Error('P&L could not read the expense filing, org settings or dismissed flags')
  }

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
  const accountNamed = (label: string) => accounts.find((a) => a.label.toLowerCase() === label.toLowerCase())?.id ?? null
  const dismissedBy = new Map<string, Set<string>>()
  for (const d of dismissals.data ?? []) {
    const id = d.instance_id as string
    dismissedBy.set(id, (dismissedBy.get(id) ?? new Set<string>()).add(d.flag_key as string))
  }
  const askUntil = dayShift(today, ASK_DAYS_AHEAD)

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
      const found: PnlFlag[] = []
      const waved = dismissedBy.get(id) ?? new Set<string>()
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

      // ── What came in ──
      const asked = (requestsBy.get(id) ?? []).map((r) => ({ status: r.status as string, amount: Number(r.amount ?? 0), quote_number: str(r.quote_number) }))
      const billed = billedTotal(asked)
      const entered = invoiced !== null && invoiced > 0 ? invoiced : 0
      const actualRevenue = round2(entered || billed.total)
      const actualFrom = entered ? 'Invoiced, from actuals' : billed.total > 0 ? 'Sent to Harken' : 'No invoice yet'

      // ── What looks wrong ──
      //
      // The quote and the COA are read from here down: to notice things, and
      // to stand in for a side of the books nobody has started.
      const pricingHref = `/portal/${id}?open=pricing`
      const open = { kind: 'link' as const, href: pricingHref, label: 'Open actuals' }
      const quoteRows = (quotesBy.get(id) ?? [])
        .map((q) => ({
          id: q.id as string,
          estimate_id: str(q.estimate_id),
          quote_seq: q.quote_seq as number,
          status: q.status as string,
          total: Number(q.total ?? 0),
          options: (q.options ?? null) as { title: string; chosen?: boolean; estimate_id?: string | null }[] | null,
          archived_at: str(q.archived_at),
        }))
        .sort((a, b) => b.quote_seq - a.quote_seq)
      const quote = pickBillableQuote(quoteRows, str(c.billing_quote_id))
      const quoteSays = quote ? `Quote ${quote.quote_seq} ${quote.status === 'accepted' ? 'was accepted at' : quote.status === 'sent' ? 'was sent at' : 'is a draft at'} ${fmtMoney(quote.total)}.` : ''
      const coas = (coasBy.get(id) ?? [])
        .filter((e) => !e.archived_at)
        .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
        .map((e) => ({
          id: e.id as string,
          title: str(e.title),
          items: ((e.estimate_items ?? []) as Row[]).map((i) => ({ label: i.label as string, amount: round2((num(i.qty) ?? 0) * Number(i.rate)) })),
        }))
      const coa = (chosenCoas(quote?.options ?? null, coas) ?? [pickSeedCoa(coas, quote?.estimate_id, quoteRows[0]?.estimate_id)])
        .flatMap((e) => e?.items ?? [])
      // A quote of several options has no total until one is picked.
      const unpicked = quote ? undefined : quoteRows.find((q) =>
        !q.archived_at && !['declined', 'expired'].includes(q.status) && q.options?.length && !q.options.some((o) => o.chosen))

      // Internal work is not billed and a cancelled course owes no answers.
      const asks = kind !== 'internal' && when.status !== 'cancelled'
      const quoted = asks && invoiced === null && billed.total === 0 && quote ? quote.total : 0
      if (quoted > 0) {
        found.push({
          key: `quote:${quote!.id}:${quoted}`, label: 'Revenue', side: 'revenue', amount: quoted, blocks: false,
          text: `Not invoiced yet. ${quoteSays}`, fix: { kind: 'invoiced', suggest: quoted },
        })
      } else if (asks && actualRevenue === 0 && unpicked) {
        found.push({
          key: 'invoice', label: 'Revenue', side: 'revenue', blocks: true,
          text: `Quote ${unpicked.quote_seq} has ${unpicked.options!.length} options and none is picked. Mark it accepted with what they took.`,
          fix: { kind: 'link', href: pricingHref, label: 'Open pricing' },
        })
      } else if (asks && actualRevenue === 0) {
        found.push({ key: 'invoice', label: 'Revenue', side: 'revenue', blocks: true, text: ['No invoice entered.', quoteSays].filter(Boolean).join(' '), fix: { kind: 'invoiced', suggest: null } })
      }
      const costsStarted = expenseLines.length + payLines.length + typedLines.length > 0
      const plannedLines = asks && !costsStarted ? coa.filter((p) => p.amount !== 0).map((p): PnlLine => ({ label: p.label, note: null, amount: p.amount })) : []
      const planned = { key: 'planned-costs', total: round2(plannedLines.reduce((t, l) => t + l.amount, 0)) }
      if (planned.total > 0) {
        found.push({
          key: planned.key, label: 'Planned costs', side: 'cost', amount: planned.total, blocks: false,
          text: 'No actual costs entered. This is the plan, and the first real cost replaces it.', fix: open,
        })
      }
      if (asks && entered && billed.total > 0 && entered !== billed.total) {
        found.push({
          key: `invoiced:${entered}:${billed.total}`, label: 'Revenue', side: 'revenue', blocks: false,
          text: `The actuals say ${fmtMoney(entered)} invoiced. Harken was asked for ${fmtMoney(billed.total)}.`,
          fix: { kind: 'invoiced', suggest: billed.total },
        })
      } else if (asks && !ran && entered && quote && quote.total !== entered) {
        found.push({
          key: `invoiced:${entered}:${quote.id}:${quote.total}`, label: 'Revenue', side: 'revenue', blocks: false,
          text: `The actuals say ${fmtMoney(entered)} invoiced. ${quoteSays}`,
          fix: { kind: 'invoiced', suggest: quote.total },
        })
      }
      if (billed.repeated) {
        found.push({
          key: 'rebilled', label: 'Invoice', side: 'revenue', blocks: false,
          text: 'Sent to Harken twice for the same amount. Counted once.',
          fix: { kind: 'link', href: '/admin/billing', label: 'Open billing' },
        })
      }

      // Everybody on the crew who is paid by the day should have a line.
      const crew = (rosterBy.get(id) ?? []).map((r) => r.instructors as Person).filter((p) => p !== null)
      const paidIds = new Set(payLines.map((l) => l.instructor_id))
      const unpaid = crew.filter((p) => p.paid_for_days !== false && !paidIds.has(p.id))
      const crewWide = payLines.some((l) => !l.instructor_id && l.amount !== 0)
      if (asks && ran && costsStarted && rolled.payTotal === 0 && (crew.length === 0 || unpaid.length > 0)) {
        found.push({ key: 'pay', label: 'Instructor pay', side: 'cost', blocks: false, text: 'None entered.', fix: open })
      } else if (asks && ran && costsStarted && unpaid.length > 0 && !crewWide) {
        found.push({
          key: `pay:${unpaid.map((p) => p.id).sort().join()}`, label: 'Instructor pay', side: 'cost', blocks: false,
          text: `None entered for ${unpaid.map((p) => p.name).join(', ')}.`, fix: open,
        })
      }
      // With no costs and no plan the whole invoice would read as profit.
      if (asks && rolled.costsTotal === 0 && planned.total <= 0) {
        found.push({ key: 'costs', label: 'Costs', side: 'cost', blocks: true, text: 'Nothing entered, and no plan to go by.', fix: open })
      }

      // Kit the client was priced for this course. Bought or not is a thing
      // only we know, and the order does not say.
      const typedForMatch = typedLines.map((l) => ({ description: l.description, amount: l.amount }))
      const hasGear = typedForMatch.some((l) => l.amount !== 0 && /gear purchase/i.test(l.description ?? ''))
        || missingCosts({ planned: [{ label: 'gear', amount: 1 }], typed: typedForMatch, expenseCategories: [] }).length === 0
      let gearAsked = false
      const gearLines: PnlLine[] = []
      for (const o of asks ? ordersBy.get(id) ?? [] : []) {
        if (o.status === 'draft' || hasGear) continue
        const lines = ((o.gear_order_lines ?? []) as Row[]).map((l) => ({
          qty: num(l.qty_wanted) ?? num(l.qty_offered), removed: Boolean(l.removed),
          unit_price: num(l.unit_price), discount_percent: num(l.discount_percent), cost_percent: num(l.cost_percent),
        }))
        const { total } = orderTotal(lines, num(o.discount_percent))
        if (total <= 0) continue
        gearAsked = true
        const made = orderProfit(lines, num(o.discount_percent), num(o.cost_percent))
        const { known, unknown } = gearCost({ clientTotal: total, costedRevenue: made.revenue, cost: made.cost })
        const title = str(o.title) ?? 'Gear order'
        const href = `/admin/gear/orders/${o.id}`
        if (known > 0) gearLines.push({ label: title, note: 'our cost, from the gear page', amount: known, href })
        if (made.uncosted > 0) {
          found.push({
            key: `gear:${o.id}:${unknown}`, label: title, side: 'cost', amount: unknown, blocks: false,
            text: known > 0
              ? `We do not know what we paid for ${made.uncosted} of the items. They count at the client’s price until then.`
              : 'We do not know what we paid. It counts at the client’s price until then.',
            fix: { kind: 'link', href, label: 'Enter our cost' },
          })
        }
      }

      if (asks && rolled.costsTotal !== 0 && (ran || (when.startsAt && when.startsAt <= askUntil))) {
        for (const m of missingCosts({ planned: coa, typed: typedForMatch, expenseCategories: expenseLines.map((l) => l.category) })) {
          if (m.key === 'gear' && (gearAsked || hasGear)) continue
          found.push({
            key: m.key, label: m.label, side: 'cost', blocks: false,
            text: 'Planned, but nothing is entered.',
            fix: { kind: 'cost', description: m.label, accountId: accountNamed(m.account) },
          })
        }
      }

      const twice = repeatedExpenses(expenseLines.filter((l) => l.submitted))
      if (twice.total > 0) {
        found.push({
          key: `twice:${twice.total}`, label: 'Expenses', side: 'cost', blocks: false,
          text: `${fmtMoney(twice.total)} may be claimed twice, on two of ${twice.people.join(' and ')}’s expense reports.`,
          fix: { kind: 'link', href: '/admin/expenses', label: 'Open expenses' },
        })
      }
      if (rolled.pending.amount > 0) {
        const who = [...new Set(rolled.pending.lines.map((l) => l.personName).filter(Boolean))].join(', ')
        found.push({
          key: `draft:${rolled.pending.amount}`, label: 'Draft expenses', side: 'cost', blocks: false,
          text: `${fmtMoney(rolled.pending.amount)} is in a draft expense report${who ? ` (${who})` : ''} and not counted.`,
          fix: { kind: 'link', href: '/admin/expenses', label: 'Open expenses' },
        })
      }

      // Whatever was waved off is out of the sum.
      const standing = (side: PnlFlag['side']) =>
        round2(found.filter((f) => f.side === side && f.amount && !waved.has(f.key)).reduce((t, f) => t + f.amount!, 0))
      const revenue = round2(actualRevenue + standing('revenue'))
      const costs = round2(rolled.costsTotal + gearLines.reduce((t, l) => t + l.amount, 0) + standing('cost'))
      const groups = [...booked]
      if (gearLines.length > 0) groups.push({ label: 'Client gear', total: round2(gearLines.reduce((t, l) => t + l.amount, 0)), lines: gearLines })
      if (planned.total > 0 && !waved.has(planned.key)) groups.push({ label: 'Planned costs', total: planned.total, lines: plannedLines, flag: planned.key })

      return {
        id, ref: c.ref_number as number,
        name: courseShortName(c.course_type as string, str(c.custom_title)),
        client: str(c.client_name)?.trim() || null,
        sector, kind, ...when,
        invoice: asks ? invoiceState(asked, entered > 0) : null,
        revenue, revenueFrom: kind === 'internal' && revenue === 0 ? 'Internal' : quoted ? `Quote ${quote?.quote_seq}, not invoiced` : actualFrom,
        costs,
        net: round2(revenue - costs),
        groups,
        ...settleFlags(found, waved, ran, planned.total > 0 && !waved.has(planned.key)),
      }
    })
    .sort((a, b) => (a.startsAt ?? 'z').localeCompare(b.startsAt ?? 'z') || a.ref - b.ref)

  return { courses, loose }
}
