// Admin Live tab: funnel, sources, devices, sales over time, event health, errors and recent activity.
// Admin only — the caller's session token is checked (sent by authFetch).
import { NextResponse } from 'next/server'
import { admin } from '../../../lib/guestTickets'
import { requestUser } from '../../../lib/hostAuth'

const OWNER_EMAIL = 'mad2288@columbia.edu'
const TZ = 'America/Chicago' // shows are in Texas; days and hours are bucketed in local time

type Row = {
  created_at: string; step: string; event_id: string | null; visitor_id: string | null
  source: string | null; device: string | null; amount: number | null; detail: string | null
}

async function isAdmin(request: Request) {
  const user = await requestUser(request)
  if (!user) return false
  if (user.email === OWNER_EMAIL) return true
  const { data } = await admin.from('admins').select('user_id').eq('user_id', user.id).maybeSingle()
  return !!data
}

const hourKey = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).format(d)
const dayKey = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)

export async function GET(request: Request) {
  if (!(await isAdmin(request))) return NextResponse.json({ error: 'Not allowed' }, { status: 403 })

  const url = new URL(request.url)
  const period = url.searchParams.get('period') === '7d' ? '7d' : url.searchParams.get('period') === '30d' ? '30d' : '1d'
  const eventFilter = url.searchParams.get('event') || null
  const now = Date.now()
  const days = period === '1d' ? 1 : period === '7d' ? 7 : 30
  const since = new Date(now - days * 86400000).toISOString()

  let funnelQ = admin.from('funnel_events')
    .select('created_at,step,event_id,visitor_id,source,device,amount,detail')
    .gte('created_at', since).order('created_at', { ascending: false }).limit(50000)
  let ordersQ = admin.from('orders')
    .select('id,created_at,event_id,total_amount,buyer_name,status')
    .eq('status', 'confirmed').gte('created_at', since).order('created_at', { ascending: false }).limit(5000)
  let ticketsQ = admin.from('tickets').select('event_id,created_at').gte('created_at', since).limit(50000)
  if (eventFilter) {
    funnelQ = funnelQ.eq('event_id', eventFilter)
    ordersQ = ordersQ.eq('event_id', eventFilter)
    ticketsQ = ticketsQ.eq('event_id', eventFilter)
  }

  const [funnelRes, ordersRes, ticketsRes, eventsRes, tickets24Res, liveRes] = await Promise.all([
    funnelQ, ordersQ, ticketsQ,
    admin.from('events').select('id,title,starts_at,status,ticket_tiers(quantity,quantity_sold)').order('starts_at', { ascending: false }).limit(200),
    admin.from('tickets').select('event_id').gte('created_at', new Date(now - 86400000).toISOString()).limit(20000),
    // "On the site now" is always the last 5 minutes, whatever the period or event filter
    admin.from('funnel_events').select('created_at,step,event_id,visitor_id').gte('created_at', new Date(now - 5 * 60000).toISOString()).order('created_at', { ascending: false }).limit(2000),
  ])

  if (funnelRes.error) {
    // Most likely the funnel_events table hasn't been created yet
    return NextResponse.json({ error: `Tracking table not ready: ${funnelRes.error.message}` }, { status: 500 })
  }

  const rows = (funnelRes.data ?? []) as Row[]
  const orders = ordersRes.data ?? []
  const events = eventsRes.data ?? []
  const titleOf = new Map<string, string>(events.map((e: any) => [e.id as string, e.title as string] as [string, string]))

  // Each visitor counts once per step. A row with no visitor id counts on its own.
  const visitorsAt = (step: string, list: Row[] = rows) => {
    const s = new Set<string>()
    list.forEach((r, i) => { if (r.step === step) s.add(r.visitor_id ?? `row-${step}-${i}`) })
    return s
  }

  const viewed = visitorsAt('event_view')
  const funnel = [
    { key: 'event_view', label: 'Viewed an event', count: viewed.size },
    { key: 'saw_tickets', label: 'Saw the ticket box', count: visitorsAt('saw_tickets').size },
    { key: 'buy_tap', label: 'Tapped Tickets', count: visitorsAt('buy_tap').size },
    { key: 'checkout_open', label: 'Reached Stripe', count: visitorsAt('checkout_open').size },
    { key: 'paid', label: 'Paid', count: visitorsAt('paid').size },
  ]

  // A visitor's device and source, from any of their tracked steps
  const deviceOf = new Map<string, string>()
  const sourceOf = new Map<string, string>()
  for (const r of rows) {
    if (!r.visitor_id) continue
    if (r.device && !deviceOf.has(r.visitor_id)) deviceOf.set(r.visitor_id, r.device)
    if (r.source && !sourceOf.has(r.visitor_id)) sourceOf.set(r.visitor_id, r.source)
  }

  type Group = { name: string; visitors: Set<string>; taps: Set<string>; paid: number; revenue: number }
  const groupBy = (keyOf: (r: Row) => string | null) => {
    const g = new Map<string, Group>()
    const get = (k: string) => { if (!g.has(k)) g.set(k, { name: k, visitors: new Set(), taps: new Set(), paid: 0, revenue: 0 }); return g.get(k)! }
    rows.forEach((r, i) => {
      const k = keyOf(r)
      if (!k) return
      const id = r.visitor_id ?? `row-${i}`
      if (r.step === 'home_view' || r.step === 'event_view') get(k).visitors.add(id)
      if (r.step === 'buy_tap') get(k).taps.add(id)
      if (r.step === 'paid') { const x = get(k); x.paid += 1; x.revenue += Number(r.amount) || 0 }
    })
    return Array.from(g.values())
      .map(x => ({ name: x.name, visitors: x.visitors.size, taps: x.taps.size, paid: x.paid, revenue: Math.round(x.revenue * 100) / 100 }))
      .sort((a, b) => b.visitors - a.visitors || b.paid - a.paid)
  }
  const sources = groupBy(r => r.source ?? (r.visitor_id ? sourceOf.get(r.visitor_id) ?? null : null) ?? 'unknown')
  const devices = groupBy(r => r.device ?? (r.visitor_id ? deviceOf.get(r.visitor_id) ?? null : null) ?? 'unknown')

  // Sales and visitors over time — hours for "today", days otherwise
  const buckets: { key: string; label: string; revenue: number; orders: number; visitors: Set<string> }[] = []
  if (period === '1d') {
    for (let h = 23; h >= 0; h--) {
      const d = new Date(now - h * 3600000)
      buckets.push({ key: hourKey(d), label: d.toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric' }).toLowerCase().replace(' ', ''), revenue: 0, orders: 0, visitors: new Set() })
    }
  } else {
    for (let n = days - 1; n >= 0; n--) {
      const d = new Date(now - n * 86400000)
      buckets.push({ key: dayKey(d), label: d.toLocaleDateString('en-US', { timeZone: TZ, month: 'short', day: 'numeric' }), revenue: 0, orders: 0, visitors: new Set() })
    }
  }
  const bucketOf = new Map<string, (typeof buckets)[number]>(buckets.map(b => [b.key, b] as [string, (typeof buckets)[number]]))
  const keyFor = (iso: string) => (period === '1d' ? hourKey(new Date(iso)) : dayKey(new Date(iso)))
  for (const o of orders) {
    const b = bucketOf.get(keyFor(o.created_at)); if (!b) continue
    b.revenue += Number(o.total_amount) || 0; b.orders += 1
  }
  rows.forEach((r, i) => {
    if (r.step !== 'home_view' && r.step !== 'event_view') return
    const b = bucketOf.get(keyFor(r.created_at)); if (b) b.visitors.add(r.visitor_id ?? `row-${i}`)
  })

  // Event health — upcoming published shows (or just the filtered one)
  const sold24 = new Map<string, number>()
  for (const t of tickets24Res.data ?? []) sold24.set(t.event_id, (sold24.get(t.event_id) ?? 0) + 1)
  const cutoff = now - 12 * 3600000
  const healthEvents = events.filter((e: any) => eventFilter ? e.id === eventFilter : e.status === 'published' && (!e.starts_at || new Date(e.starts_at).getTime() >= cutoff))
  const eventHealth = healthEvents.map((e: any) => {
    const tiers = e.ticket_tiers ?? []
    const capacity = tiers.reduce((s: number, t: any) => s + (t.quantity || 0), 0)
    const sold = tiers.reduce((s: number, t: any) => s + (t.quantity_sold || 0), 0)
    const evRows = rows.filter(r => r.event_id === e.id)
    const views = visitorsAt('event_view', evRows).size
    const taps = visitorsAt('buy_tap', evRows).size
    const reached = visitorsAt('checkout_open', evRows).size
    const paid = visitorsAt('paid', evRows).size
    const errors = evRows.filter(r => r.step === 'checkout_error').length
    const flags: { level: 'good' | 'warning' | 'critical'; text: string }[] = []
    if (capacity > 0 && sold >= capacity) flags.push({ level: 'good', text: 'Sold out' })
    else if (capacity > 0 && sold / capacity >= 0.9) flags.push({ level: 'warning', text: 'Almost sold out — add a tier?' })
    if (errors > 0) flags.push({ level: 'critical', text: `${errors} checkout error${errors === 1 ? '' : 's'}` })
    if (views >= 25 && taps === 0) flags.push({ level: 'warning', text: 'People look, nobody taps Tickets' })
    if (reached >= 5 && paid === 0) flags.push({ level: 'warning', text: 'People reach Stripe but don’t pay' })
    return {
      id: e.id, title: e.title, starts_at: e.starts_at, capacity, sold,
      last24h: sold24.get(e.id) ?? 0, views, taps, reached, paid,
      revenue: Math.round(orders.filter((o: any) => o.event_id === e.id).reduce((s: number, o: any) => s + (Number(o.total_amount) || 0), 0) * 100) / 100,
      flags,
    }
  }).sort((a: any, b: any) => (a.starts_at ?? '').localeCompare(b.starts_at ?? ''))

  const errors = rows.filter(r => r.step === 'checkout_error').slice(0, 25).map(r => ({
    at: r.created_at, event: r.event_id ? titleOf.get(r.event_id) ?? 'Unknown event' : null, detail: r.detail, device: r.device, source: r.source,
  }))

  // Recent activity: purchases come from orders (complete history); the other steps from tracking
  const activity = [
    ...orders.slice(0, 40).map((o: any) => ({ at: o.created_at, step: 'paid', event: titleOf.get(o.event_id) ?? null, amount: Number(o.total_amount) || 0, source: null as string | null, device: null as string | null, detail: o.buyer_name ? String(o.buyer_name).split(' ')[0] : null })),
    ...rows.filter(r => r.step !== 'paid' && r.step !== 'home_view').slice(0, 60).map(r => ({ at: r.created_at, step: r.step, event: r.event_id ? titleOf.get(r.event_id) ?? null : null, amount: r.amount, source: r.source, device: r.device, detail: r.step === 'checkout_error' ? r.detail : null })),
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 50)

  // Live: who's on the site in the last 5 minutes, and where
  const liveLatest = new Map<string, { step: string; event_id: string | null }>()
  ;(liveRes.data ?? []).forEach((r: any, i: number) => { const id = r.visitor_id ?? `live-${i}`; if (!liveLatest.has(id)) liveLatest.set(id, { step: r.step, event_id: r.event_id }) })
  const liveWhere = new Map<string, number>()
  for (const v of liveLatest.values()) {
    const where = v.step === 'home_view' ? 'Main page' : v.event_id ? titleOf.get(v.event_id) ?? 'An event' : 'Site'
    liveWhere.set(where, (liveWhere.get(where) ?? 0) + 1)
  }

  const revenue = orders.reduce((s: number, o: any) => s + (Number(o.total_amount) || 0), 0)
  const siteVisitors = new Set<string>()
  rows.forEach((r, i) => { if (r.step === 'home_view' || r.step === 'event_view') siteVisitors.add(r.visitor_id ?? `row-${i}`) })

  return NextResponse.json({
    period,
    totals: {
      revenue: Math.round(revenue * 100) / 100,
      orders: orders.length,
      tickets: (ticketsRes.data ?? []).length,
      visitors: siteVisitors.size,
      conversion: viewed.size > 0 ? Math.round((funnel[4].count / viewed.size) * 1000) / 10 : null,
      errors: rows.filter(r => r.step === 'checkout_error').length,
      abandoned: rows.filter(r => r.step === 'abandoned').length,
    },
    live: { now: liveLatest.size, where: Array.from(liveWhere.entries()).map(([where, count]) => ({ where, count })).sort((a, b) => b.count - a.count) },
    funnel,
    sources,
    devices,
    series: buckets.map(b => ({ label: b.label, revenue: Math.round(b.revenue * 100) / 100, orders: b.orders, visitors: b.visitors.size })),
    eventHealth,
    errors,
    activity,
    events: events.map((e: any) => ({ id: e.id, title: e.title })),
  })
}
