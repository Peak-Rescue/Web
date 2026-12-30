// Finding a course by its number.
//
// The number is stored as 71 and shown as PR-0071, and people type whichever
// they have in front of them: "PR-71", "pr 71", "#71", "PR-0071", or a quote
// number, "PR-0071-Q2". Matching any of those as plain text against the padded
// form finds nothing, so a number that says it is a number is compared as one.

/** How a course's number is written everywhere it is shown. */
export function courseRef(refNumber: number): string {
  return `PR-${String(refNumber).padStart(4, '0')}`
}

const REF = /^(?:pr-?#?|#)(\d+)(?:-q\d*)?$/

/** Whether every word typed is somewhere in the course: its number, or the
    given text. */
export function matchesCourseSearch(query: string, refNumber: number, text: (string | null | undefined)[]): boolean {
  const q = query.trim().toLowerCase().replace(/\bpr[\s-]*#?\s*(?=\d)/g, 'pr-')
  if (!q) return true
  const hay = [courseRef(refNumber), ...text].filter(Boolean).join(' ').toLowerCase()
  return q.split(/\s+/).every((word) => {
    const ref = word.match(REF)
    // Said to be a course number, so exactly that course: PR-7 is not PR-71.
    if (ref) return Number(ref[1]) === refNumber
    return hay.includes(word)
  })
}

/** The course number somebody typed, bare digits included, or null when they
    are searching for words. */
export function courseNumberIn(query: string): number | null {
  const m = query.trim().toLowerCase().match(/^(?:pr[\s-]*)?#?\s*(\d+)(?:-q\d*)?$/)
  return m ? Number(m[1]) : null
}
