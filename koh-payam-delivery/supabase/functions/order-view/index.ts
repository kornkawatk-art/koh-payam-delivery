// GET  /order-view?token=<link_token>
// POST /order-view   { token }
//   -> sanitized customer-facing order JSON (see shape below).
//
// config.toml sets verify_jwt = false: customers open this from an emailed link
// with no Supabase session. The `link_token` is the only credential.
//
// The response MUST NOT leak: the order `id`, `link_token`, any team/profile
// data, refund_amount, or audit rows.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4'
import { cors } from '../_shared/cors.ts'
import { customerKey } from '../_shared/customerKey.ts'
import { foamBalance, sentEvents, type FoamEvent } from '../_shared/foamBalance.ts'
import { CLAIM_WINDOW_MS, isLinkValid } from '../_shared/linkWindow.ts'

const JSON_HEADERS = { ...cors, 'Content-Type': 'application/json' }
// The link is viewable for 7 days after shipping; claims close after 48h
// (_shared/linkWindow.ts). isLinkValid serves both the primary order's expiry
// check and the sibling-order filter below so the two never drift apart.

// Best-effort, in-memory, per-instance rate limit (~60 req/min/IP). NOT durable
// and NOT shared across edge-function instances — a determined caller can still
// get through. Enough to blunt a naive scraper hammering one token.
const RL_MAX = 60
const RL_WINDOW_MS = 60_000
const rl = new Map<string, { count: number; resetAt: number }>()
function rateLimited(ip: string): boolean {
  const now = Date.now()
  const entry = rl.get(ip)
  if (!entry || now > entry.resetAt) {
    rl.set(ip, { count: 1, resetAt: now + RL_WINDOW_MS })
    return false
  }
  entry.count += 1
  return entry.count > RL_MAX
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })

  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown'
  if (rateLimited(ip)) return new Response('rate limited', { status: 429, headers: cors })

  const url = new URL(req.url)
  let token: string | null = url.searchParams.get('token')
  if (!token && req.method === 'POST') {
    try {
      token = (await req.json())?.token ?? null
    } catch {
      token = null
    }
  }
  if (!token) return new Response('token required', { status: 400, headers: cors })

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  )
  const { data: o, error } = await admin
    .from('orders')
    .select(
      '*, order_items(product_name,makro_item_id,qty_ordered,qty_shipped,shortage_qty,status,line_no,is_fresh), evidence_photos(r2_key,taken_at), claims(id,type,description,status,resolution,created_at,refund_amount,claim_items(qty,order_items(product_name,makro_item_id))), ship_days(boats)',
    )
    .eq('link_token', token)
    .single()
  if (error || !o) return new Response('not found', { status: 404, headers: cors })

  const shippedMs = o.shipped_at ? new Date(o.shipped_at).getTime() : null

  // I3: link expires 7 days after the order shipped. Not-yet-shipped orders stay
  // viewable indefinitely. Expired links get the same 404 as an unknown token so
  // the customer page shows its existing "link not found / expired" message.
  if (!isLinkValid(o.shipped_at)) {
    return new Response('not found', { status: 404, headers: cors })
  }

  // Customer grouping: sibling orders are POs that share this customer's phone
  // number and the same ship date — one purchase split across multiple Makro
  // orders that ship together. The requester already holds a valid, unexpired
  // token proving they are this phone number's customer, so surfacing sibling
  // tokens for orders sharing that same phone+day is the point of this
  // feature. Only orders that would themselves pass the same not-expired
  // check are included. customer_phone itself is never put in the response.
  let siblingOrders: { orderNo: string; status: string; token: string }[] = []
  if (o.customer_phone) {
    const { data: siblings } = await admin
      .from('orders')
      .select('makro_order_no,status,shipped_at,link_token')
      .eq('customer_phone', o.customer_phone)
      .eq('ship_date', o.ship_date)
      .neq('id', o.id)
    siblingOrders = ((siblings ?? []) as Array<Record<string, unknown>>)
      .filter((s) => isLinkValid(s.shipped_at as string | null))
      .map((s) => ({
        orderNo: s.makro_order_no as string,
        status: s.status as string,
        token: s.link_token as string,
      }))
  }

  const base = Deno.env.get('R2_PUBLIC_BASE_URL')
  const boats = (o.ship_days?.boats ?? []) as Array<{ id: string; name: string }>
  const boat = boats.find((b) => b.id === o.boat_id)
  const canClaim =
    o.status === 'shipped' && shippedMs != null && Date.now() - shippedMs <= CLAIM_WINDOW_MS
  const claimDeadlineAt = shippedMs != null ? new Date(shippedMs + CLAIM_WINDOW_MS).toISOString() : null

  // Order by line_no so the customer form's `orderItemIndex` lines up with the
  // same ordering submit-claim uses to resolve it back to an order_items row.
  const items = ((o.order_items ?? []) as Array<Record<string, unknown>>)
    .slice()
    .sort((a, b) => Number(a.line_no) - Number(b.line_no))
  const claims = (o.claims ?? []) as Array<Record<string, unknown>>

  // Foam boxes this customer still holds (feature/foam-boxes). Best effort:
  // before migration 0031 the tables don't exist and this stays 0.
  let foamBoxesOutstanding = 0
  try {
    const { data: settings } = await admin
      .from('app_settings')
      .select('foam_tracking_start')
      .maybeSingle()
    const start = (settings as { foam_tracking_start?: string } | null)?.foam_tracking_start
    if (start) {
      const key = customerKey(o)
      let q = admin
        .from('orders')
        .select('customer_name_en,customer_phone,status,shipped_at,foam_box_count')
        .eq('status', 'shipped')
        .gte('shipped_at', start)
      // digits, not the raw phone -- one customer's POs can format it differently
      q = q.eq('customer_phone_digits', String(o.customer_phone ?? '').replace(/\D/g, ''))
      const [{ data: mine }, { data: moves }] = await Promise.all([
        q,
        admin.from('foam_box_moves').select('kind,qty,created_at').eq('customer_key', key),
      ])
      const ships = (
        (mine ?? []) as Array<{
          customer_name_en: string
          customer_phone: string | null
          status: string
          shipped_at: string | null
          foam_box_count: number | null
        }>
      ).filter((r) => customerKey(r) === key)
      const events: FoamEvent[] = [
        ...sentEvents(ships, start),
        ...((moves ?? []) as Array<{ kind: 'return' | 'set'; qty: number; created_at: string }>).map(
          (m) => ({ at: m.created_at, kind: m.kind, qty: m.qty }),
        ),
      ]
      foamBoxesOutstanding = foamBalance(events).balance
    }
  } catch (e) {
    console.error('order-view foam balance', e)
  }

  // ใบส่งของ (migration 0044): barcodes per item. Best effort -- before 0044 the note shows 6-digit codes.
  const barcodes = new Map<string, string[]>()
  const itemIds = [...new Set(items.map((i) => String(i.makro_item_id ?? '')).filter(Boolean))]
  if (itemIds.length) {
    const { data: codes, error: eB } = await admin.from('item_barcodes').select('item_id,barcodes').in('item_id', itemIds)
    if (eB) console.error('order-view barcodes', eB.message)
    for (const r of (codes ?? []) as Array<{ item_id: string; barcodes: string[] }>) barcodes.set(r.item_id, r.barcodes ?? [])
  }
  // Shown only once Makro has filled in what it shipped: before that every line reads 0 delivered.
  const deliveryNote = items.some((i) => Number(i.qty_shipped) > 0)
    ? {
        orderNo: o.makro_order_no,
        customerName: o.customer_name_en,
        memberCard: o.member_card ?? null,
        invoiceNo: o.invoice_no ?? null,
        shipDate: o.ship_date,
        island: o.island ?? null,
        boatName: boat?.name ?? null,
        boxes: { paper: o.paper_box_count ?? 0, foam: o.foam_box_count ?? 0, piece: o.piece_count ?? 0 },
        syncedAt: o.synced_at ?? null,
        items: items.map((i, n) => ({
          lineNo: Number(i.line_no ?? n + 1),
          itemId: (i.makro_item_id as string) || null,
          productName: i.product_name,
          barcodes: i.makro_item_id ? (barcodes.get(String(i.makro_item_id)) ?? []) : [],
          ordered: Number(i.qty_ordered),
          shipped: Number(i.qty_shipped),
          isShort: i.status === 'short',
        })),
      }
    : null

  const body = {
    orderNo: o.makro_order_no,
    customerNameEn: o.customer_name_en,
    // 'payam' | 'chang', or null while a manager hasn't picked it yet
    island: o.island ?? null,
    shipDate: o.ship_date,
    status: o.status,
    boatName: boat?.name ?? null,
    siblingOrders,
    paperBoxCount: o.paper_box_count,
    foamBoxCount: o.foam_box_count,
    pieceCount: o.piece_count,
    // Amount only — payment_method/payment_status stay internal (Q3a/Q8).
    outstandingAmount: o.outstanding_amount > 0 ? Number(o.outstanding_amount) : null,
    foamBoxesOutstanding,
    items: items.map((i) => ({
      productName: i.product_name,
      itemId: i.makro_item_id ?? null,
      orderedQty: Number(i.qty_ordered),
      shippedQty: Number(i.qty_shipped),
      isShort: i.status === 'short',
      // null for orders imported before fresh/dry was captured -> the page
      // shows one flat list, same as the team's order detail.
      isFresh: typeof i.is_fresh === 'boolean' ? i.is_fresh : null,
    })),
    shortages: items
      .filter((i) => i.status === 'short')
      .map((i) => ({
        productName: i.product_name,
        orderedQty: Number(i.qty_ordered),
        shippedQty: Number(i.qty_shipped),
      })),
    // Both stages ('pack' and 'handoff') are shown to the customer, oldest
    // first so the pack shots precede the pier hand-off shots.
    evidencePhotos: ((o.evidence_photos ?? []) as Array<{ r2_key: string; taken_at: string | null }>)
      .slice()
      .sort((a, b) => new Date(a.taken_at ?? 0).getTime() - new Date(b.taken_at ?? 0).getTime())
      .map((p) => `${base}/${p.r2_key}`),
    claimDeadlineAt,
    canClaim,
    deliveryNote,
    claims: claims.map((c) => ({
      id: c.id,
      type: c.type,
      items: ((c.claim_items ?? []) as Array<Record<string, unknown>>).map((ci) => ({
        productName:
          (ci.order_items as { product_name?: string } | null)?.product_name ?? null,
        itemId:
          (ci.order_items as { makro_item_id?: string } | null)?.makro_item_id ?? null,
        qty: Number(ci.qty),
      })),
      // I7: never leak internal team notes. ClaimDetail appends manager notes as
      // lines prefixed with `[ทีม] `; strip those, keep the customer's own text.
      description: String(c.description ?? '')
        .split('\n')
        .filter((line) => !line.startsWith('[ทีม]'))
        .join('\n')
        .trim(),
      status: c.status,
      resolution: c.resolution,
      createdAt: c.created_at,
    })),
  }
  return new Response(JSON.stringify(body), { headers: JSON_HEADERS })
})
