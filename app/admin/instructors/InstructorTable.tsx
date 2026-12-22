'use client'

import { useState, useMemo } from 'react'
import { ROLE_SOLID, ROLE_MUTED, ROLE_DOT, roleInitial, asInstanceRole } from '@/lib/staffing-roles'
import Link from 'next/link'
import { CERT_META, CERT_GROUPS, certStatus, certsOfType, type CertType, type CertGroup } from '@/lib/certs'
import { CAPABILITY_META, CAPABILITY_ORDER, type CapabilityCategory, type CapabilityRole } from '@/lib/capabilities'
import { formatPhone } from '@/lib/phone'

type RawCert = {
  id: string
  cert_type: string
  level: string | null
  notes: string | null
  expires_at: string | null
  instructor_cert_documents: { id: string; url: string; file_name: string | null }[]
}

type RawCapability = {
  category: CapabilityCategory
  role: CapabilityRole
}

type Instructor = {
  id: string  // instructors.id
  name: string
  first_name: string | null
  last_name: string | null
  email: string | null
  phone: string | null
  invite_status: 'active' | 'invited' | 'not_invited'
  instructor_certs: RawCert[]
  instructor_capabilities: RawCapability[]
}

type StatusFilter = 'all' | 'current' | 'expiring' | 'expired'

const LEVEL_ORDER: Partial<Record<CertType, string[]>> = {
  emt:         ['Basic', 'Intermediate', 'Paramedic'],
  amga_rock:   ['Apprentice', 'Assistant', 'Certified'],
  amga_alpine: ['Apprentice', 'Assistant', 'Certified'],
  amga_ski:    ['Apprentice', 'Assistant', 'Certified'],
  sprat:       ['Level 1', 'Level 2', 'Level 3'],
  avy:         ['Rec 1', 'Rec 2', 'Pro 1', 'Pro 2'],
  lnt:         ['LNT 1 (Trainer)', 'LNT 2 (Master Educator)'],
}

const LEVEL_LABEL: Record<string, string> = {
  'Apprentice':              'Apprentice',
  'Assistant':               'Assistant',
  'Certified':               'Certified',
  'Basic':                   'EMT-B',
  'Intermediate':            'EMT-I',
  'Paramedic':               'Para',
  'Level 1':                 'L1',
  'Level 2':                 'L2',
  'Level 3':                 'L3',
  'Rec 1':                   'Rec 1',
  'Rec 2':                   'Rec 2',
  'Pro 1':                   'Pro 1',
  'Pro 2':                   'Pro 2',
  'LNT 1 (Trainer)':         'LNT 1',
  'LNT 2 (Master Educator)': 'LNT 2',
}

function levelLabel(level: string, _certType: string): string {
  return LEVEL_LABEL[level] ?? level
}

function StatusDot({ status, level, certType, notes }: { status: string; level: string | null; certType: string; notes: string | null }) {
  const textColors = {
    current:  'text-green-400',
    expiring: 'text-yellow-400',
    expired:  'text-red-400',
    missing:  'text-zinc-600',
  }
  const dotColors = {
    current:  'bg-green-400',
    expiring: 'bg-yellow-400',
    expired:  'bg-red-400',
    missing:  'bg-zinc-700',
  }

  const isOther = certType === 'other_ems' || certType === 'other'
  const abbr = isOther && notes
    ? notes.slice(0, 6)
    : level ? levelLabel(level, certType) : null

  if (abbr && status !== 'missing') {
    return (
      <span
        className={`inline-flex items-center justify-center rounded px-1 py-0.5 text-[10px] font-bold leading-none bg-zinc-800 ${textColors[status as keyof typeof textColors] ?? 'text-zinc-400'}`}
        title={isOther ? (notes ?? status) : (level ?? status)}
      >
        {abbr}
      </span>
    )
  }

  return (
    <span
      className={`inline-block w-2.5 h-2.5 rounded-full ${dotColors[status as keyof typeof dotColors] ?? 'bg-zinc-700'}`}
      title={level ?? status}
    />
  )
}

const DOT_COLORS = {
  current:  'bg-green-400',
  expiring: 'bg-yellow-400',
  expired:  'bg-red-400',
  missing:  'bg-zinc-700',
}

function GroupSummaryCell({ group, certs }: { group: CertGroup; certs: RawCert[] }) {
  return (
    <td className="py-3 px-3 text-center align-middle border-b border-zinc-900">
      <div className="flex flex-wrap justify-center gap-1">
        {group.certs.flatMap(type => {
          const held = certsOfType(certs, type)
          return (held.length > 0 ? held : [undefined]).map(cert => ({ type, cert }))
        }).map(({ type, cert }) => {
          const status = cert ? certStatus(cert.expires_at) : 'missing'
          return (
            <span
              key={cert?.id ?? type}
              className={`inline-block w-2 h-2 rounded-full ${DOT_COLORS[status]}`}
              title={`${CERT_META[type].label}: ${status}`}
            />
          )
        })}
      </div>
    </td>
  )
}

export function InstructorTable({ instructors, isAdmin = false }: { instructors: Instructor[]; isAdmin?: boolean }) {
  const [requiredCerts, setRequiredCerts] = useState<Set<CertType>>(new Set())
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [levelFilters, setLevelFilters] = useState<Map<CertType, number>>(new Map())
  const [disciplineFilter, setDisciplineFilter] = useState<Map<CapabilityCategory, CapabilityRole | 'any'>>(new Map())
  // Cert groups start collapsed to their summary dots; only Disciplines
  // ('capabilities', not a cert group) opens expanded.
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(
    () => new Set(CERT_GROUPS.map(g => g.id))
  )
  const [previewDoc, setPreviewDoc] = useState<{ url: string; name: string } | null>(null)
  const [emailsCopied, setEmailsCopied] = useState(false)

  function toggleDiscipline(cat: CapabilityCategory) {
    setDisciplineFilter(prev => {
      const next = new Map(prev)
      if (next.has(cat)) next.delete(cat)
      else next.set(cat, 'any')
      return next
    })
  }

  function setDisciplineRole(cat: CapabilityCategory, role: CapabilityRole | 'any') {
    setDisciplineFilter(prev => {
      const next = new Map(prev)
      if (next.get(cat) === role) next.set(cat, 'any')
      else next.set(cat, role)
      return next
    })
  }

  function isImage(url: string) {
    return /\.(jpe?g|png|gif|webp|svg)(\?|$)/i.test(url)
  }

  function toggleCert(type: CertType) {
    setRequiredCerts(prev => {
      const next = new Set(prev)
      if (next.has(type)) {
        next.delete(type)
        setLevelFilters(lf => { const m = new Map(lf); m.delete(type); return m })
      } else {
        next.add(type)
      }
      return next
    })
  }

  function setMinLevel(type: CertType, levelIndex: number) {
    setLevelFilters(prev => {
      const next = new Map(prev)
      if (next.get(type) === levelIndex) {
        next.delete(type)
      } else {
        next.set(type, levelIndex)
        setRequiredCerts(rc => new Set([...rc, type]))
      }
      return next
    })
  }

  function toggleGroup(id: string) {
    setCollapsedGroups(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const filtered = useMemo(() => {
    const effective = new Set([...requiredCerts, ...levelFilters.keys()])

    return instructors.filter(instructor => {
      if (effective.size > 0) {
        for (const type of effective) {
          const minIdx = levelFilters.get(type)
          const levels = LEVEL_ORDER[type]
          const holds = certsOfType(instructor.instructor_certs, type).some(cert => {
            if (certStatus(cert.expires_at) === 'expired') return false
            if (minIdx !== undefined && levels && cert.level) {
              return levels.indexOf(cert.level) >= minIdx
            }
            return true
          })
          if (!holds) return false
        }
      }

      if (statusFilter !== 'all') {
        const hasMatchingStatus = instructor.instructor_certs.some(
          c => certStatus(c.expires_at) === statusFilter
        )
        if (!hasMatchingStatus) return false
      }

      if (disciplineFilter.size > 0) {
        const capMap = Object.fromEntries(instructor.instructor_capabilities.map(c => [c.category, c.role])) as Partial<Record<CapabilityCategory, CapabilityRole>>
        for (const [cat, roleFilter] of disciplineFilter) {
          const role = capMap[cat]
          if (!role) return false
          if (roleFilter !== 'any' && role !== roleFilter) return false
        }
      }

      return true
    })
  }, [instructors, requiredCerts, levelFilters, statusFilter, disciplineFilter])

  const hasFilters = requiredCerts.size > 0 || statusFilter !== 'all' || levelFilters.size > 0 || disciplineFilter.size > 0

  function clearAll() {
    setRequiredCerts(new Set())
    setStatusFilter('all')
    setLevelFilters(new Map())
    setDisciplineFilter(new Map())
  }

  function copyEmails() {
    const emails = filtered.map(i => i.email).filter(Boolean).join(', ')
    navigator.clipboard.writeText(emails)
    setEmailsCopied(true)
    setTimeout(() => setEmailsCopied(false), 2000)
  }


  return (
    <div>
      {/* Filter bar */}
      <div className="mb-6 p-4 bg-zinc-900 rounded-lg border border-zinc-800 space-y-4">

        {/* Cert presence — grouped by category */}
        <div className="space-y-2">
          <span className="text-xs font-medium text-zinc-400 uppercase tracking-wider">Has cert</span>
          {CERT_GROUPS.map(group => (
            <div key={group.id} className="flex flex-wrap items-center gap-3">
              <span className="text-xs text-zinc-500 w-20 shrink-0">{group.label}</span>
              <div className="flex flex-wrap gap-2">
                {group.certs.map(type => {
                  const active = requiredCerts.has(type) || levelFilters.has(type)
                  const levels = LEVEL_ORDER[type as CertType]
                  const activeIdx = levelFilters.get(type as CertType)
                  return (
                    <div key={type} className="flex items-center gap-0.5">
                      <button
                        onClick={() => toggleCert(type as CertType)}
                        className={`px-2.5 py-1 text-xs font-medium transition-colors ${
                          active ? 'bg-pr-red-light text-white' : 'bg-zinc-800 text-zinc-400 hover:bg-zinc-700 hover:text-white'
                        } ${active && levels ? 'rounded-l' : 'rounded'}`}
                      >
                        {CERT_META[type as CertType].label}
                      </button>
                      {active && levels && levels.map((level, idx) => {
                        const isMin = activeIdx === idx
                        const isAbove = activeIdx !== undefined && idx > activeIdx
                        const isLast = idx === levels.length - 1
                        return (
                          <button
                            key={level}
                            onClick={() => setMinLevel(type as CertType, idx)}
                            title={level}
                            className={`px-2 py-1 text-[10px] font-bold transition-colors ${isLast ? 'rounded-r' : ''} ${
                              isMin
                                ? 'bg-pr-red text-white'
                                : isAbove
                                ? 'bg-pr-red/30 text-pr-red-light hover:bg-pr-red/50'
                                : 'bg-zinc-700 text-zinc-400 hover:bg-zinc-600 hover:text-white'
                            }`}
                          >
                            {levelLabel(level, type)}
                          </button>
                        )
                      })}
                    </div>
                  )
                })}
              </div>
            </div>
          ))}
        </div>

        {/* Status */}
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs font-medium text-zinc-400 uppercase tracking-wider shrink-0">Status</span>
          <div className="flex gap-2">
            {(['all', 'current', 'expiring', 'expired'] as const).map(s => (
              <button
                key={s}
                onClick={() => setStatusFilter(s)}
                className={`px-2.5 py-1 rounded text-xs font-medium transition-colors capitalize ${
                  statusFilter === s
                    ? 'bg-pr-red-light text-white'
                    : 'bg-zinc-800 text-zinc-400 hover:bg-zinc-700 hover:text-white'
                }`}
              >
                {s === 'all' ? 'Any' : s}
              </button>
            ))}
          </div>
        </div>

        {/* Disciplines */}
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs font-medium text-zinc-400 uppercase tracking-wider shrink-0">Disciplines</span>
          <div className="flex flex-wrap gap-2">
            {CAPABILITY_ORDER.map(cat => {
              const roleFilter = disciplineFilter.get(cat)
              const active = roleFilter !== undefined
              return (
                <div key={cat} className="flex items-center gap-0.5">
                  <button
                    onClick={() => toggleDiscipline(cat)}
                    className={`px-2.5 py-1 rounded-l text-xs font-medium transition-colors ${
                      active
                        ? 'bg-teal-700 text-white'
                        : 'bg-zinc-800 text-zinc-400 hover:bg-zinc-700 hover:text-white'
                    } ${active ? '' : 'rounded'}`}
                  >
                    {CAPABILITY_META[cat].label}
                  </button>
                  {active && (
                    <>
                      <button
                        onClick={() => setDisciplineRole(cat, 'lead')}
                        className={`px-2 py-1 text-[10px] font-bold transition-colors ${
                          roleFilter === 'lead' ? ROLE_SOLID.lead : `${ROLE_MUTED.lead} hover:brightness-125`
                        }`}
                      >L</button>
                      <button
                        onClick={() => setDisciplineRole(cat, 'assist')}
                        className={`px-2 py-1 text-[10px] font-bold rounded-r transition-colors ${
                          roleFilter === 'assist' ? ROLE_SOLID.assist : `${ROLE_MUTED.assist} hover:brightness-125`
                        }`}
                      >A</button>
                    </>
                  )}
                </div>
              )
            })}
          </div>
        </div>

        <div className="flex items-center justify-between pt-1">
          <button
            onClick={copyEmails}
            disabled={filtered.length === 0}
            className="flex items-center gap-2 px-4 py-2 rounded font-medium text-sm transition-colors disabled:opacity-40 disabled:cursor-not-allowed bg-pr-red hover:bg-pr-red-dark text-white"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/>
            </svg>
            {emailsCopied ? 'Copied!' : `Copy ${filtered.length} email address${filtered.length === 1 ? '' : 'es'}`}
          </button>
          {hasFilters && (
            <button
              onClick={clearAll}
              className="text-xs text-zinc-500 hover:text-white underline underline-offset-2"
            >
              Clear all filters
            </button>
          )}
        </div>
      </div>

      <div className="text-xs text-zinc-500 mb-3">
        {filtered.length === instructors.length
          ? `${instructors.length} instructors`
          : `${filtered.length} of ${instructors.length} instructors`}
      </div>

      {/* Table scrolls with the page — no inner scroll box, so there is a
          single scroll context. The header rows stick to the viewport just
          below the fixed site nav (h-16 md:h-20), and the instructor column
          sticks left if the page ever scrolls horizontally. Borders live on
          cells (border-separate) so they travel with the sticky header. */}
      <div>
        <table className="w-full text-sm border-separate border-spacing-0">
          <thead className="sticky top-16 md:top-20 z-20 bg-pr-bg">
            {/* Group header row */}
            <tr>
              <th rowSpan={2} className="sticky left-0 z-10 bg-pr-bg text-left py-3 pr-6 text-zinc-400 font-medium whitespace-nowrap align-bottom border-b border-zinc-800">
                Instructor
              </th>
              {CERT_GROUPS.map(group => {
                const collapsed = collapsedGroups.has(group.id)
                const activeCerts = group.certs.filter(t => requiredCerts.has(t) || levelFilters.has(t))
                return (
                  <th
                    key={group.id}
                    colSpan={collapsed ? 1 : group.certs.length}
                    rowSpan={collapsed ? 2 : 1}
                    className={`text-center py-2 px-2 font-medium whitespace-nowrap border-l border-zinc-800 ${
                      collapsed ? 'border-b border-zinc-800' : 'border-b border-zinc-700'
                    } ${activeCerts.length > 0 ? 'text-pr-red-light' : 'text-zinc-300'}`}
                  >
                    <button
                      onClick={() => toggleGroup(group.id)}
                      className="flex items-center justify-center gap-1 mx-auto hover:text-white transition-colors"
                      title={collapsed ? `Expand ${group.label}` : `Collapse ${group.label}`}
                    >
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        width="10" height="10"
                        viewBox="0 0 24 24"
                        fill="none" stroke="currentColor" strokeWidth="2.5"
                        strokeLinecap="round" strokeLinejoin="round"
                        className={`transition-transform ${collapsed ? '-rotate-90' : ''}`}
                      >
                        <polyline points="6 9 12 15 18 9" />
                      </svg>
                      <span className="text-xs">{group.label}</span>
                      {activeCerts.length > 0 && (
                        <span className="px-1 py-0.5 rounded-full bg-pr-red/20 text-pr-red-light text-[9px] font-bold leading-none">
                          {activeCerts.length}
                        </span>
                      )}
                    </button>
                  </th>
                )
              })}
              {/* Capabilities group header */}
              {(() => {
                const collapsed = collapsedGroups.has('capabilities')
                return (
                  <th
                    colSpan={collapsed ? 1 : CAPABILITY_ORDER.length}
                    rowSpan={collapsed ? 2 : 1}
                    className={`text-center py-2 px-2 font-medium whitespace-nowrap border-l border-zinc-700 text-zinc-300 ${
                      collapsed ? 'border-b border-zinc-800' : 'border-b border-zinc-700'
                    }`}
                  >
                    <button
                      onClick={() => toggleGroup('capabilities')}
                      className="flex items-center justify-center gap-1 mx-auto hover:text-white transition-colors"
                      title={collapsed ? 'Expand Disciplines' : 'Collapse Disciplines'}
                    >
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        width="10" height="10"
                        viewBox="0 0 24 24"
                        fill="none" stroke="currentColor" strokeWidth="2.5"
                        strokeLinecap="round" strokeLinejoin="round"
                        className={`transition-transform ${collapsed ? '-rotate-90' : ''}`}
                      >
                        <polyline points="6 9 12 15 18 9" />
                      </svg>
                      <span className="text-xs">Disciplines</span>
                    </button>
                  </th>
                )
              })()}
            </tr>
            {/* Individual cert + capability header row — only for expanded groups */}
            <tr>
              {CERT_GROUPS.flatMap(group => {
                if (collapsedGroups.has(group.id)) return []
                return group.certs.map(type => (
                  <th
                    key={type}
                    className={`text-center py-2 px-2 font-medium whitespace-nowrap text-xs transition-colors border-b border-zinc-800 ${
                      requiredCerts.has(type) || levelFilters.has(type) ? 'text-pr-red-light' : 'text-zinc-500'
                    }`}
                  >
                    {CERT_META[type].label}
                  </th>
                ))
              })}
              {!collapsedGroups.has('capabilities') && CAPABILITY_ORDER.map(cat => (
                <th
                  key={cat}
                  className="text-center py-2 px-2 font-medium whitespace-nowrap text-xs text-zinc-500 border-b border-zinc-800"
                >
                  {CAPABILITY_META[cat].label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={99} className="py-10 text-center text-zinc-500">
                  No instructors match the current filters
                </td>
              </tr>
            ) : filtered.map((instructor) => {
              const capMap = Object.fromEntries(instructor.instructor_capabilities.map(c => [c.category, c.role])) as Partial<Record<CapabilityCategory, CapabilityRole>>

              return (
                <tr key={instructor.id} className="group hover:bg-zinc-900/50">
                  <td className="sticky left-0 z-10 bg-pr-bg group-hover:bg-zinc-900 py-3 pr-6 whitespace-nowrap border-b border-zinc-900">
                    {isAdmin ? (
                      <Link href={`/admin/instructors/${instructor.id}`} className="font-medium hover:text-pr-red-light transition-colors">
                        {instructor.first_name ? `${instructor.first_name} ${instructor.last_name ?? ''}`.trim() : instructor.name}
                      </Link>
                    ) : (
                      <span className="font-medium">
                        {instructor.first_name ? `${instructor.first_name} ${instructor.last_name ?? ''}`.trim() : instructor.name}
                      </span>
                    )}
                    {isAdmin && instructor.invite_status !== 'active' && (
                      <div className="mt-0.5">
                        <span className={`inline-block px-1.5 py-0.5 text-[9px] font-medium rounded ${
                          instructor.invite_status === 'invited'
                            ? 'bg-yellow-900/60 text-yellow-300'
                            : 'bg-zinc-800 text-zinc-500'
                        }`}>
                          {instructor.invite_status === 'invited' ? 'Invite sent' : 'Not invited'}
                        </span>
                      </div>
                    )}
                    {instructor.email && <div className="text-xs text-zinc-400 mt-0.5">{instructor.email}</div>}
                    {instructor.phone && <div className="text-xs text-zinc-500">{formatPhone(instructor.phone)}</div>}
                  </td>
                  {CERT_GROUPS.flatMap(group => {
                    if (collapsedGroups.has(group.id)) {
                      return [<GroupSummaryCell key={group.id} group={group} certs={instructor.instructor_certs} />]
                    }
                    return group.certs.map(type => {
                      const held = certsOfType(instructor.instructor_certs, type)
                      return (
                        <td key={type} className="py-3 px-2 text-center border-b border-zinc-900">
                          <div className="flex justify-center gap-2">
                            {(held.length > 0 ? held : [undefined]).map(cert => (
                              <div key={cert?.id ?? type} className="flex flex-col items-center">
                                <div className="h-6 flex items-center justify-center">
                                  <StatusDot status={cert ? certStatus(cert.expires_at) : 'missing'} level={cert?.level ?? null} certType={type} notes={cert?.notes ?? null} />
                                </div>
                                <div className="h-5 flex items-center justify-center gap-2">
                                  {(cert?.instructor_cert_documents ?? []).map((doc, i) => (
                                    <button
                                      key={doc.id}
                                      onClick={() => setPreviewDoc({ url: doc.url, name: doc.file_name ?? `Document ${i + 1}` })}
                                      className="text-zinc-500 hover:text-pr-red-light cursor-pointer"
                                      title={doc.file_name ?? `Document ${i + 1}`}
                                    >
                                      <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>
                                      </svg>
                                    </button>
                                  ))}
                                </div>
                              </div>
                            ))}
                          </div>
                        </td>
                      )
                    })
                  })}
                  {collapsedGroups.has('capabilities') ? (
                    <td className="py-3 px-3 text-center align-middle border-b border-zinc-900">
                      <div className="flex flex-wrap justify-center gap-1">
                        {CAPABILITY_ORDER.map(cat => {
                          const role = capMap[cat]
                          return (
                            <span
                              key={cat}
                              className={`inline-block w-2 h-2 rounded-full ${role ? ROLE_DOT[asInstanceRole(role)] : 'bg-zinc-700'}`}
                              title={`${CAPABILITY_META[cat].label}${role ? `: ${role}` : ''}`}
                            />
                          )
                        })}
                      </div>
                    </td>
                  ) : CAPABILITY_ORDER.map(cat => {
                    const role = capMap[cat]
                    return (
                      <td key={cat} className="py-3 px-2 text-center border-b border-zinc-900">
                        {role ? (
                          <span className={`inline-flex items-center justify-center rounded px-1.5 py-0.5 text-[10px] font-bold leading-none ${ROLE_MUTED[asInstanceRole(role)]}`}>
                            {roleInitial(role)}
                          </span>
                        ) : (
                          <span className="inline-block w-2.5 h-2.5 rounded-full bg-zinc-800" />
                        )}
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {previewDoc && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70"
          onClick={() => setPreviewDoc(null)}
        >
          <div
            className="relative bg-zinc-900 rounded-lg shadow-xl max-w-4xl w-full mx-4 overflow-hidden"
            style={{ maxHeight: '90vh' }}
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-2 border-b border-zinc-700">
              <span className="text-sm text-zinc-300 truncate">{previewDoc.name}</span>
              <button onClick={() => setPreviewDoc(null)} className="text-zinc-400 hover:text-white ml-4 text-lg leading-none">&times;</button>
            </div>
            {isImage(previewDoc.url) ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={previewDoc.url} alt={previewDoc.name} className="max-w-full max-h-[80vh] object-contain mx-auto block p-4" />
            ) : (
              <iframe
                src={`https://docs.google.com/viewer?url=${encodeURIComponent(previewDoc.url)}&embedded=true`}
                className="w-full border-0"
                style={{ height: '80vh' }}
              />
            )}
          </div>
        </div>
      )}

      <div className="mt-8 flex flex-wrap items-center gap-6 text-xs text-zinc-400">
        <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-green-400" /> Current</span>
        <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-yellow-400" /> Expiring &lt;60 days</span>
        <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-red-400" /> Expired</span>
        <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-zinc-600" /> Not on file</span>
        <span className="flex items-center gap-1.5"><span className="inline-flex items-center justify-center rounded px-1.5 py-0.5 text-[10px] font-bold leading-none bg-teal-900/60 text-teal-300">L</span> Discipline: Lead</span>
        <span className="flex items-center gap-1.5"><span className="inline-flex items-center justify-center rounded px-1.5 py-0.5 text-[10px] font-bold leading-none bg-blue-900/60 text-blue-300">A</span> Discipline: Assist</span>
      </div>
    </div>
  )
}
