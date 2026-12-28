import { NextResponse } from 'next/server'
import { newQrSecret } from '../../../lib/liveQr'
import Stripe from 'stripe'
import { createClient } from '@supabase/supabase-js'
import { Resend } from 'resend'
import { sendOrderEmail } from '../../../lib/guestTickets'
import { recordPromoUse } from '../../../lib/promo'

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
)

const resend = new Resend(process.env.RESEND_API_KEY)

export async function POST(request: Request) {
  const body = await request.text()
  const signature = request.headers.get('stripe-signature')!

  let event: Stripe.Event

  try {
    event = stripe.webhooks.constructEvent(
      body,
      signature,
      process.env.STRIPE_WEBHOOK_SECRET!,
    )
  } catch (err: any) {
    console.error('Webhook signature failed:', err.message)
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 })
  }

  if (event.type === 'checkout.session.completed') {
    const session = event.data.object as Stripe.Checkout.Session
    await handleCheckoutComplete(session)
  }

  // Someone opened Stripe checkout but never paid (Stripe sends this when the session times out).
  // Only arrives if "checkout.session.expired" is turned on for this webhook in the Stripe dashboard.
  if (event.type === 'checkout.session.expired') {
    const session = event.data.object as Stripe.Checkout.Session
    const m = session.metadata ?? {}
    try {
      await supabase.from('funnel_events').insert({
        step: 'abandoned', event_id: m.event_id ?? null, tier_id: m.tier_id ?? null,
        visitor_id: m.vid ?? null, source: m.src ?? null, amount: (session.amount_total ?? 0) / 100,
      })
    } catch (e) { console.error('Funnel (abandoned) not recorded:', e) }
  }

  return NextResponse.json({ received: true })
}

async function handleCheckoutComplete(session: Stripe.Checkout.Session) {
  const { event_id, tier_id, quantity, user_id, buyer_name, promo_id, promo_code, discount_each } = session.metadata ?? {}

  if (!event_id || !tier_id || !quantity) {
    console.error('Missing metadata:', session.id)
    return
  }

  const qty = parseInt(quantity)
  const buyerEmail = session.customer_details?.email ?? ''
  const buyerName = buyer_name || session.customer_details?.name || ''

  try {
    const { data: order, error: orderError } = await supabase
      .from('orders')
      .insert({
        event_id,
        user_id: user_id ?? null,
        status: 'confirmed',
        total_amount: (session.amount_total ?? 0) / 100,
        stripe_payment_intent_id: session.payment_intent as string,
        buyer_email: buyerEmail,
        buyer_name: buyerName,
        ...(promo_code ? { promo_code, discount_amount: Math.round(Number(discount_each || 0) * qty * 100) / 100 } : {}),
      })
      .select()
      .single()

    if (orderError) throw orderError

    const ticketRows = Array.from({ length: qty }, () => ({
      order_id: order.id,
      event_id,
      tier_id,
      user_id: user_id ?? null,
      holder_name: buyerName || null,
      qr_code: `PULSE-${crypto.randomUUID()}`,
      qr_secret: newQrSecret(),
    }))

    const { error: ticketError } = await supabase.from('tickets').insert(ticketRows)
    if (ticketError) throw ticketError

    await supabase.rpc('increment_tickets_sold', {
      p_tier_id: tier_id,
      p_qty: qty,
    })

    // One completed order = one use of the promo code
    if (promo_id) {
      try { await recordPromoUse(promo_id) } catch (e) { console.error('Promo use not recorded:', e) }
    }

    // Funnel: the purchase, tied to the visitor and source (admin Live tab). Never blocks the order.
    try {
      await supabase.from('funnel_events').insert({
        step: 'paid', event_id, tier_id,
        visitor_id: session.metadata?.vid ?? null, source: session.metadata?.src ?? null,
        amount: (session.amount_total ?? 0) / 100, detail: String(qty),
      })
    } catch (e) { console.error('Funnel (paid) not recorded:', e) }

    if (buyerEmail) {
      try {
        const { data: eventData } = await supabase
          .from('events')
          .select('title, starts_at, venue_name')
          .eq('id', event_id)
          .single()

        const { data: tier } = await supabase
          .from('ticket_tiers')
          .select('name, price')
          .eq('id', tier_id)
          .single()

        const eventDate = eventData?.starts_at
          ? new Date(eventData.starts_at).toLocaleDateString('en-US', {
              weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
            })
          : 'Date TBD'

        const eventTitle = eventData?.title ?? 'Event'
        const tierName = tier?.name ?? 'Ticket'

        // Tickets + "View your tickets" link; guests also get nudged to make an account with this email
        await sendOrderEmail(order.id, { guest: !user_id })

        console.log('Paid ticket email sent to:', buyerEmail)

        // Notify admin of new sale
        try {
          const adminHtml = `<!DOCTYPE html><html><body style="margin:0;padding:32px;background:#000;font-family:Arial,sans-serif;color:#f0f0f0;">
            <div style="max-width:480px;margin:0 auto;">
              <div style="font-size:24px;font-weight:900;color:#ffaa33;margin-bottom:24px;letter-spacing:3px;">pulse · new sale</div>
              <div style="background:#0d0800;border:1px solid rgba(255,170,51,0.2);border-radius:12px;padding:20px;margin-bottom:16px;">
                <div style="font-size:18px;font-weight:700;color:#fff;margin-bottom:4px;">${eventTitle}</div>
                <div style="font-size:13px;color:#888;margin-bottom:12px;">${tierName} · ${eventDate}${eventData?.venue_name ? ` · ${eventData.venue_name}` : ''}</div>
                <div style="font-size:13px;color:#aaa;">Buyer: <strong style="color:#fff;">${buyerName || 'Unknown'}</strong></div>
                <div style="font-size:13px;color:#aaa;">Email: <strong style="color:#ffaa33;">${buyerEmail}</strong></div>
              </div>
            </div>
          </body></html>`

          await resend.emails.send({
            from: 'PULSE <tickets@pulsetickets.vip>',
            to: 'mad2288@columbia.edu',
            subject: `Ticket sold: ${buyerName || buyerEmail} → ${eventTitle}`,
            html: adminHtml,
          })
        } catch (adminErr) {
          console.error('Admin notify failed:', adminErr)
        }
      } catch (emailError) {
        console.error('Email failed:', emailError)
      }
    }

    console.log(`Order ${order.id} confirmed for event ${event_id}`)
  } catch (err) {
    console.error('Error processing checkout:', err)
  }
}