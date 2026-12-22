import { redirect, notFound } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { signCertDocs } from '@/lib/cert-docs'
import { workEmail } from '@/lib/contacts'
import { signInAddresses } from '@/lib/sign-in-address'
import CertGrid from '@/app/instructor/CertGrid'
import ProfileForm from '@/app/instructor/ProfileForm'
import AvatarEditor from '@/components/AvatarEditor'
import InfoHint from '@/components/InfoHint'
import SignInAddressPicker from '@/components/SignInAddressPicker'
import SaveButton from '@/components/SaveButton'
import CapabilityPanel from '@/app/admin/instructors/CapabilityPanel'
import SectorPanel from '@/app/admin/instructors/SectorPanel'
import TeamPageToggle from '@/app/admin/instructors/TeamPageToggle'
import StudentContactToggles from '@/app/admin/instructors/StudentContactToggles'
import CalendarInviteStatus from '@/app/admin/instructors/CalendarInviteStatus'
import CourseAlertsForm from '@/app/instructor/CourseAlertsForm'
import EmploymentPanel from '@/app/admin/instructors/EmploymentPanel'
import ExemptToggle from '@/app/admin/instructors/ExemptToggle'
import ExpenseReportToField from '@/app/admin/instructors/ExpenseReportToField'
import DeleteInstructorButton from '@/app/admin/instructors/DeleteInstructorButton'
import { InviteButton } from '@/app/admin/instructors/InviteButton'
import {
  adminUpsertCert,
  adminDeleteCert,
  adminAddCertDocument,
  adminDeleteCertDocument,
  adminUpdateProfile,
  adminUpdateInstructorProfile,
  adminUpdateInstructorEmail,
  adminSetSignInAddress,
  adminSendInvite,
} from './actions'

type InviteStatus = 'active' | 'invited' | 'not_invited'

export default async function AdminInstructorDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params  // instructors.id

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const { data: callerProfile } = await createAdminClient()
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .single()

  if (callerProfile?.role !== 'admin') redirect('/dashboard')

  const admin = createAdminClient()

  // Look up by instructors.id (the URL param)
  const { data: instructor } = await admin
    .from('instructors')
    .select('id, name, email, sign_in_emails, slug, profile_id, invite_sent_at, show_on_team_page, show_email, show_phone, bio, avatar, avatar_position, avatar_scale, sectors, salaried, annual_salary, paid_for_days, calendar_invites, course_alert_muted_disciplines, course_alert_muted_sectors, instructor_capabilities(category, role)')
    .eq('id', id)
    .single()

  if (!instructor) notFound()

  // Get linked profile if it exists
  const profile = instructor.profile_id
    ? (await admin
        .from('profiles')
        .select('id, first_name, last_name, email, phone, role, emergency_name, emergency_relationship, emergency_phone, is_exempt, expense_report_to, home_address, size_shirt, size_pants, size_gloves, size_hat, size_shoes, size_harness')
        .eq('id', instructor.profile_id)
        .single()).data
    : null

  // The addresses this account could answer to. Only meaningful once there is
  // an account: an unlinked record has nothing to move.
  const signInOptions = instructor.profile_id
    ? await signInAddresses(admin, instructor.profile_id)
    : []

  // Get certs if profile is linked
  const { data: certs } = profile
    ? await admin
        .from('instructor_certs')
        .select('id, cert_type, level, expires_at, notes, updated_at, instructor_cert_documents(id, url, file_name, created_at)')
        .eq('instructor_id', profile.id)
        .order('cert_type')
        .order('created_at')
    : { data: [] }

  // cert-documents is private — hand the UI short-lived signed URLs.
  const certsWithDocs = await Promise.all(
    (certs ?? []).map(async (c) => ({
      ...c,
      instructor_cert_documents: await signCertDocs(admin, c.instructor_cert_documents ?? []),
    }))
  )

  const inviteStatus: InviteStatus = instructor.profile_id
    ? 'active'
    : instructor.invite_sent_at
      ? 'invited'
      : 'not_invited'

  const capabilities = (instructor.instructor_capabilities ?? []) as { category: string; role: string }[]
  const displayName = profile?.first_name
    ? `${profile.first_name} ${profile.last_name ?? ''}`.trim()
    : instructor.name

  return (
    <main className="min-h-screen bg-zinc-950 text-white pt-16 md:pt-20">
      <div className="max-w-4xl mx-auto px-4 py-10">
        <div className="mb-8">
          <Link href="/admin/instructors" className="text-sm text-zinc-500 hover:text-zinc-300 transition-colors">
            ← All Instructor Profiles
          </Link>
          <div className="flex items-center gap-3 mt-3">
            <h1 className="text-2xl font-bold">{displayName}</h1>
            {inviteStatus === 'active' && (
              <span className="px-2 py-0.5 text-xs font-medium rounded-full bg-teal-900/60 text-teal-300">Active</span>
            )}
            {inviteStatus === 'invited' && (
              <span className="px-2 py-0.5 text-xs font-medium rounded-full bg-yellow-900/60 text-yellow-300">Invite sent</span>
            )}
            {inviteStatus === 'not_invited' && (
              <span className="px-2 py-0.5 text-xs font-medium rounded-full bg-zinc-800 text-zinc-400">Not invited</span>
            )}
          </div>
          {instructor.email && <p className="text-zinc-400 mt-1">{instructor.email}</p>}
        </div>

        {/* Active — option to send a sign-in link */}
        {inviteStatus === 'active' && instructor.email && (
          <div className="mb-10 px-4 py-4 bg-zinc-900 border border-zinc-700 rounded-lg flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium">Portal account active</p>
              <p className="text-xs text-zinc-500 mt-0.5">Send a sign-in link if they need access to their account.</p>
            </div>
            <InviteButton
              action={adminSendInvite.bind(null, instructor.id)}
              label="Send sign-in link"
              className="shrink-0 px-4 py-2 text-sm font-medium bg-zinc-700 hover:bg-zinc-600 disabled:opacity-50 text-white rounded transition-colors"
            />
          </div>
        )}

        {/* Invite banner for instructors without a portal account */}
        {inviteStatus !== 'active' && (
          <div className="mb-10 px-4 py-4 bg-zinc-900 border border-zinc-700 rounded-lg flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium">
                {inviteStatus === 'invited' ? 'Waiting for instructor to accept their invite' : 'This instructor doesn\'t have a portal account yet'}
              </p>
              <p className="text-xs text-zinc-500 mt-0.5">
                {inviteStatus === 'invited'
                  ? 'Contact info and certifications will be available once they log in.'
                  : 'Send an invite so they can set up their profile and access course materials.'}
              </p>
            </div>
            {inviteStatus === 'not_invited' && instructor.email && (
              <InviteButton
                action={adminSendInvite.bind(null, instructor.id)}
                label="Send invite"
                className="shrink-0 px-4 py-2 text-sm font-medium bg-zinc-700 hover:bg-zinc-600 disabled:opacity-50 text-white rounded transition-colors"
              />
            )}
            {inviteStatus === 'invited' && (
              <InviteButton
                action={adminSendInvite.bind(null, instructor.id)}
                label="Resend invite"
                className="shrink-0 px-4 py-2 text-sm font-medium bg-zinc-700 hover:bg-zinc-600 disabled:opacity-50 text-white rounded transition-colors"
              />
            )}
          </div>
        )}

        {/* Email — separate form so it can't be nested */}
        <section className="mb-10">
          <h2 className="text-lg font-semibold mb-4 inline-flex items-center gap-1.5">
            Email &amp; sign-in
            <InfoHint below text="Three different jobs. One address receives what the portal sends them, one signs them in, and their personal contact address is set on their own profile." />
          </h2>
          <form action={adminUpdateInstructorEmail.bind(null, instructor.id)} className="p-6 bg-zinc-900 rounded-lg border border-zinc-800 space-y-4">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">
                Where we email them
                <InfoHint text="The staff record's address: invites, course alerts, calendar invites and staffing requests all go here. It does not decide how they sign in." />
              </label>
              <input
                type="email"
                name="email"
                defaultValue={instructor.email ?? ''}
                placeholder="instructor@peak-rescue.com"
                className="w-full bg-zinc-800 border border-zinc-700 rounded px-3 py-2 text-sm focus:outline-none focus:border-zinc-500"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">
                Other accounts they hold
                <InfoHint text="Addresses this person already has a separate account under. Arriving on one of those, they are still recognized as staff. Nothing is ever sent to them — only the address above. Separate several with commas." />
              </label>
              <input
                type="text"
                name="sign_in_emails"
                defaultValue={(instructor.sign_in_emails ?? []).join(', ')}
                className="w-full bg-zinc-800 border border-zinc-700 rounded px-3 py-2 text-sm focus:outline-none focus:border-zinc-500"
              />
            </div>
            <SaveButton className="px-3 py-2 bg-pr-red hover:bg-pr-red-dark text-white rounded text-sm font-medium transition-colors">
              Save
            </SaveButton>
          </form>

          {instructor.profile_id && signInOptions.length > 0 && (
            <div className="mt-4 p-6 bg-zinc-900 rounded-lg border border-zinc-800">
              <h3 className="text-sm font-medium text-zinc-300 mb-3 inline-flex items-center gap-1.5">
                Portal login email
                <InfoHint text="The address they type on the login page, and where their code is sent. Changing it moves the account — their old address stops working, so tell them before you do it." />
              </h3>
              <SignInAddressPicker
                options={signInOptions}
                onChoose={adminSetSignInAddress.bind(null, instructor.profile_id)}
                subject={instructor.name.trim().split(/\s+/)[0] || 'They'}
              />
            </div>
          )}
        </section>

        {/* What reaches them, and how. Both rows are theirs to set on their own
            profile; here they are read only — see CalendarInviteStatus. */}
        <section className="mb-10">
          <h2 className="text-lg font-semibold mb-4">Notifications</h2>
          <div className="space-y-2">
            <CalendarInviteStatus invited={instructor.calendar_invites} />
            {profile?.role === 'admin' && (
              <CourseAlertsForm
                readOnly
                mutedDisciplines={instructor.course_alert_muted_disciplines ?? []}
                mutedSectors={instructor.course_alert_muted_sectors ?? []}
              />
            )}
          </div>
        </section>

        {/* Public profile — bio + photo */}
        <section className="mb-10">
          <h2 className="text-lg font-semibold mb-4">Public Profile</h2>
          <form action={adminUpdateInstructorProfile.bind(null, instructor.id)} className="space-y-4 p-6 bg-zinc-900 rounded-lg border border-zinc-800">
            <AvatarEditor
              name={instructor.name}
              currentAvatar={instructor.avatar}
              currentPosition={instructor.avatar_position}
              currentScale={instructor.avatar_scale}
            />
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Bio</label>
              <textarea
                name="bio"
                defaultValue={instructor.bio ?? ''}
                rows={6}
                className="w-full bg-zinc-800 border border-zinc-700 rounded px-3 py-2 text-sm focus:outline-none focus:border-zinc-500 resize-y"
                placeholder="Write a short bio for the public profile…"
              />
            </div>
            <SaveButton className="px-4 py-2 bg-pr-red hover:bg-pr-red-dark text-white rounded text-sm font-medium transition-colors">
              Save profile
            </SaveButton>
          </form>
        </section>

        {profile ? (
          <>
            <section className="mb-10">
              <h2 className="text-lg font-semibold mb-4 inline-flex items-center gap-1.5">
                Contact Info
                <InfoHint text="Theirs to set on their own profile. Where we reach them personally — their expense report copies, messages from the crew. Not what they sign in with." />
              </h2>
              <ProfileForm
                initialEmail={profile.email ?? null}
                initialPhone={profile.phone ?? null}
                initialEmergencyName={profile.emergency_name ?? null}
                initialEmergencyRelationship={profile.emergency_relationship ?? null}
                initialEmergencyPhone={profile.emergency_phone ?? null}
                initialHomeAddress={profile.home_address ?? null}
                initialSizes={profile}
                onUpdateProfile={adminUpdateProfile.bind(null, profile.id)}
              />
            </section>

            <section className="mb-10">
              <h2 className="text-lg font-semibold mb-4">Certifications</h2>
              <CertGrid
                initialCerts={certsWithDocs}
                actions={{
                  upsertCert: adminUpsertCert.bind(null, profile.id),
                  deleteCert: adminDeleteCert.bind(null, profile.id),
                  addCertDocument: adminAddCertDocument.bind(null, profile.id),
                  deleteCertDocument: adminDeleteCertDocument.bind(null, profile.id),
                }}
              />
            </section>
          </>
        ) : (
          <div className="py-8 text-center text-sm text-zinc-500 border border-zinc-800 rounded-lg">
            Contact info and certifications will appear here once the instructor logs in.
          </div>
        )}

        <section className="mb-10">
          <h2 className="text-lg font-semibold mb-4">Team Page</h2>
          <TeamPageToggle instructorId={instructor.id} initialValue={instructor.show_on_team_page} />
        </section>

        {/* Sat beside the team page toggle, which is the other question of
            this kind: who, outside the crew, gets to see what. */}
        <section className="mb-10">
          <h2 className="text-lg font-semibold mb-4">Contact info shared with students</h2>
          <StudentContactToggles
            instructorId={instructor.id}
            showEmail={instructor.show_email !== false}
            showPhone={Boolean(instructor.show_phone)}
            hasWorkEmail={Boolean(workEmail(instructor.email))}
            hasPhone={Boolean(profile?.phone)}
          />
        </section>

        {/* How they are paid, not what they are paid: the rate depends on
            their role and the course type, so it is checked on each course's
            pay rows rather than carried around with them. Three questions,
            none derived from another: the crew answers them in every
            combination there is — salaried and paid for days and earning
            overtime, salaried and paid for days and exempt from it, salaried
            and not paid for days at all. */}
        <section className="mb-10">
          <h2 className="text-lg font-semibold mb-4">Employment</h2>
          <EmploymentPanel
            instructorId={instructor.id}
            salaried={Boolean(instructor.salaried)}
            annualSalary={
              instructor.annual_salary === null || instructor.annual_salary === undefined
                ? null
                : Number(instructor.annual_salary)
            }
            paidForDays={instructor.paid_for_days !== false}
            exemptToggle={
              profile ? <ExemptToggle profileId={profile.id} initialValue={profile.is_exempt ?? false} /> : null
            }
          />
          {profile && (
            <div className="mt-2">
              <ExpenseReportToField
                profileId={profile.id}
                initialValue={profile.expense_report_to ?? null}
                defaultTo={process.env.EXPENSE_REPORT_TO || 'info@peak-rescue.com'}
              />
            </div>
          )}
        </section>

        <section className="mb-10">
          <h2 className="text-lg font-semibold mb-1">Sector</h2>
          <p className="text-xs text-zinc-500 mb-3">Which client types this instructor can work.</p>
          <SectorPanel instructorId={instructor.id} initialSectors={instructor.sectors ?? []} />
        </section>

        <section className="mb-10">
          <h2 className="text-lg font-semibold mb-1">Disciplines</h2>
          <p className="text-xs text-zinc-500 mb-3">What they&rsquo;re signed off to run, and at what level.</p>
          <CapabilityPanel
            instructorId={instructor.id}
            initialCapabilities={capabilities as Parameters<typeof CapabilityPanel>[0]['initialCapabilities']}
          />
        </section>

        <div className="mt-16 pt-8 border-t border-zinc-800 flex items-center justify-between">
          <div>
            <p className="text-sm font-medium text-zinc-400">Delete instructor</p>
            <p className="text-xs text-zinc-600 mt-0.5">Permanently removes this record. Cannot be undone.</p>
          </div>
          <DeleteInstructorButton instructorId={instructor.id} displayName={displayName} />
        </div>
      </div>
    </main>
  )
}
