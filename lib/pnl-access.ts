// Who may open the profit and loss.
//
// Narrower than admin on purpose: five people are admins, and Nadav asked for
// this door to be his and Micah's alone. By id rather than by email, because
// an address here is contact detail anyone can edit on their own profile.
//
// It guards the roll-up, not the numbers under it. Every admin can still open
// one course and read its actuals.
const PNL_READERS = new Set([
  '6c55ff58-5e8f-4631-a73d-37d42c7cceef', // Nadav
  '9f961539-8cbd-4860-8eb8-7c97568fe0d9', // Micah
])

/** Both halves: a reader who stops being an admin loses the page too. */
export function canSeePnl(userId: string | null | undefined, role: string | null | undefined): boolean {
  return role === 'admin' && Boolean(userId && PNL_READERS.has(userId))
}
