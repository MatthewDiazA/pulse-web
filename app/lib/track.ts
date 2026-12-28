// Client: records each step a visitor takes toward buying (for the admin Live tab).
// No personal info — just an anonymous random id per browser, where the visit came from,
// and the device type. Sent with sendBeacon so it survives the jump to Stripe.
'use client'

export type Step = 'home_view' | 'event_view' | 'saw_tickets' | 'buy_tap' | 'checkout_open' | 'checkout_error'

const randomId = () => {
  try { return crypto.randomUUID() } catch { return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}` }
}

/** Anonymous id that stays the same for this browser across visits */
export function visitorId(): string | null {
  try {
    let v = localStorage.getItem('pulse_vid')
    if (!v) { v = randomId(); localStorage.setItem('pulse_vid', v) }
    return v
  } catch { return null }
}

/** Where this visit came from — worked out on the first page of the visit, then remembered */
export function visitSource(): string {
  try { const s = sessionStorage.getItem('pulse_src'); if (s) return s } catch {}
  const params = new URLSearchParams(window.location.search)
  let src = (params.get('utm_source') || params.get('ref') || '').trim()
  if (!src) {
    // Instagram / TikTok / Facebook open links in their own browsers, which usually hide the referrer
    const ua = navigator.userAgent
    if (/Instagram/i.test(ua)) src = 'instagram'
    else if (/musical_ly|TikTok|BytedanceWebview/i.test(ua)) src = 'tiktok'
    else if (/FBAN|FBAV|FB_IAB/i.test(ua)) src = 'facebook'
  }
  if (!src) {
    let host = ''
    try { host = document.referrer ? new URL(document.referrer).hostname.replace(/^www\./, '') : '' } catch {}
    if (!host || host === window.location.hostname) src = 'direct'
    else if (/instagram/.test(host)) src = 'instagram'
    else if (/tiktok/.test(host)) src = 'tiktok'
    else if (/facebook|fb\.com|fb\.me/.test(host)) src = 'facebook'
    else if (/^t\.co$|twitter|^x\.com$/.test(host)) src = 'x'
    else if (/google\./.test(host)) src = 'google'
    else if (/linktr\.ee/.test(host)) src = 'linktree'
    else if (/snapchat/.test(host)) src = 'snapchat'
    else if (/reddit/.test(host)) src = 'reddit'
    else src = host
  }
  src = src.toLowerCase().slice(0, 40)
  try { sessionStorage.setItem('pulse_src', src) } catch {}
  return src
}

export function track(step: Step, data: { eventId?: string | null; tierId?: string | null; amount?: number | null; detail?: string | null } = {}) {
  if (typeof window === 'undefined' || window.location.hostname === 'localhost') return
  const body = JSON.stringify({
    step,
    event_id: data.eventId ?? null,
    tier_id: data.tierId ?? null,
    amount: data.amount ?? null,
    detail: data.detail ? String(data.detail).slice(0, 200) : null,
    visitor_id: visitorId(),
    source: visitSource(),
  })
  try {
    if (navigator.sendBeacon && navigator.sendBeacon('/api/track', new Blob([body], { type: 'application/json' }))) return
  } catch {}
  fetch('/api/track', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {})
}
