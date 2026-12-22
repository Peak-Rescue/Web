// Ski rental sizes on the course page. Reads for itself so the course page's
// own batched rounds stay as they are; it renders beside them, not after them.

import { createAdminClient } from '@/lib/supabase/admin'
import { loadCourseRentalSizes, loadMyRentalSizes, rentalAskEmail, courseNameOf, siteUrl } from '@/lib/rental-sizes'
import { BuildOnly } from './CourseMode'
import { SubHead, BETWEEN_BLOCKS } from './sections'
import RentalSizesForm from './RentalSizesForm'
import RentalSizesPanel from './RentalSizesPanel'

export default async function RentalSizesSection({
  instanceId,
  userId,
  asks,
  showTasks,
  staffCanEdit,
  courseType,
  customTitle,
}: {
  instanceId: string
  userId: string | null
  asks: boolean
  showTasks: boolean
  staffCanEdit: boolean
  courseType: string
  customTitle: string | null
}) {
  const admin = createAdminClient()

  if (showTasks) {
    // Off: a quiet switch, and only while building. Most courses never rent.
    if (!asks) {
      if (!staffCanEdit) return null
      return (
        <BuildOnly>
          <div className={BETWEEN_BLOCKS}>
            <RentalSizesPanel instanceId={instanceId} on={false} people={[]} preview={null} statusUrl={null} canEdit />
          </div>
        </BuildOnly>
      )
    }
    const [people, { data: link }] = await Promise.all([
      loadCourseRentalSizes(admin, instanceId),
      admin.from('course_instances').select('rental_status_token').eq('id', instanceId).single(),
    ])
    const statusUrl = staffCanEdit && link?.rental_status_token
      ? `${siteUrl()}/rental-status/${link.rental_status_token}`
      : null
    const first = people.find((p) => !p.sizes)
    const preview = first
      ? rentalAskEmail('{first name}', courseNameOf({ course_type: courseType, custom_title: customTitle }), instanceId)
      : null
    return (
      <div className={BETWEEN_BLOCKS}>
        <SubHead title="Ski rental sizes" note="What the rental shop needs for each skier" />
        <RentalSizesPanel instanceId={instanceId} on people={people} preview={preview} statusUrl={statusUrl} canEdit={staffCanEdit} />
      </div>
    )
  }

  if (!asks || !userId) return null
  const mine = await loadMyRentalSizes(admin, instanceId, userId)
  if (!mine) return null
  return (
    <div className={BETWEEN_BLOCKS}>
      <SubHead title="Ski rental sizes" note={mine.sizes ? 'In' : 'Fill in before the course starts'} />
      <RentalSizesForm instanceId={instanceId} mine={mine} />
    </div>
  )
}
