'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'

/** Re-reads the page once a minute while it is on screen, and on coming back
    to it: a phone left on this page should not be showing this morning. */
export default function KeepFresh() {
  const router = useRouter()
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') router.refresh()
    }
    const timer = setInterval(refresh, 60_000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [router])
  return null
}
