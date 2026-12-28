// Records one funnel step from the site (see app/lib/track.ts). Public, so everything is
// whitelisted and trimmed; the table is only readable with the service key (admin Live tab).
import { NextResponse } from 'next/server'
import { admin } from '../../lib/guestTickets'

const STEPS = new Set(['home_view', 'event_view', 'saw_tickets', 'buy_tap', 'checkout_open', 'checkout_error'])
const short = (v: unknown, n: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null)

export async function POST(request: Request) {
  try {
    const b = await request.json()
    if (!STEPS.has(b?.step)) return new NextResponse(null, { status: 204 })
    const ua = request.headers.get('user-agent') ?? ''
    const amount = Number(b.amount)
    await admin.from('funnel_events').insert({
      step: b.step,
      event_id: short(b.event_id, 64),
      tier_id: short(b.tier_id, 64),
      visitor_id: short(b.visitor_id, 64),
      source: short(b.source, 40),
      device: /Mobi|Android|iPhone|iPad/i.test(ua) ? 'mobile' : 'desktop',
      amount: Number.isFinite(amount) && b.amount !== null ? amount : null,
      detail: short(b.detail, 200),
    })
  } catch {}
  // Tracking never shows an error to the visitor
  return new NextResponse(null, { status: 204 })
}
