const Stripe = require('stripe');
const SUPABASE_URL = 'https://ucopmutxwsrgnudsyuhz.supabase.co';

async function loadOrder(id) {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) throw new Error('Invoice service is not configured.');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const url = SUPABASE_URL + '/rest/v1/orders?id=eq.' + encodeURIComponent(id) + '&select=id,service,status,payload,created_at';
  const response = await fetch(url, { headers: { apikey: key, Authorization: 'Bearer ' + key } });
  if (!response.ok) throw new Error('Invoice record could not be loaded.');
  const rows = await response.json();
  return rows[0];
}

const { randomBytes, createHash } = require('crypto');
const normal = value => String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const cents = value => Math.round(Number(value) * 100);
const fail = (message, status = 409) => Object.assign(new Error(message), { status });
const paid = p => p.paymentStatus === 'Paid' || p.invoice?.status === 'Paid' || p.invoiceRef?.paymentStatus === 'Paid';
function headers() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' };
}
async function admin(req) {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) throw fail('Please sign in again.', 401);
  const userRes = await fetch(SUPABASE_URL + '/auth/v1/user', { headers: { apikey: process.env.SUPABASE_SERVICE_ROLE_KEY, Authorization: auth } });
  if (!userRes.ok) throw fail('Please sign in again.', 401);
  const user = await userRes.json();
  const profile = await fetch(SUPABASE_URL + '/rest/v1/profiles?id=eq.' + encodeURIComponent(user.id) + '&select=role', { headers: headers() });
  if (!profile.ok || (await profile.json())[0]?.role !== 'admin') throw fail('Administrator access required.', 403);
}
// Compare-and-set prevents changing a record that received a payment or was edited since it was read.
async function replacePayload(id, before, after) {
  const query = new URLSearchParams({ id: 'eq.' + id, payload: 'eq.' + JSON.stringify(before), select: 'id' });
  const result = await fetch(SUPABASE_URL + '/rest/v1/orders?' + query, {
    method: 'PATCH', headers: { ...headers(), Prefer: 'return=representation' }, body: JSON.stringify({ payload: after })
  });
  if (!result.ok || (await result.json()).length !== 1) throw fail('An invoice changed during the merge. Refresh and try again.');
}
async function mergeInvoices(req, res) {
  const locked = new Map(), completed = new Map();
  let committed = false;
  try {
    await admin(req);
    const { ids, tokens } = req.body;
    if (!Array.isArray(ids) || !Array.isArray(tokens) || ids.length < 2 || ids.length > 30 || ids.length !== tokens.length || new Set(ids).size !== ids.length) throw fail('Select between two and 30 different invoices.', 400);
    const rows = await Promise.all(ids.map(loadOrder));
    const sources = rows.map((row, i) => {
      const p = row?.payload || {}, inv = p.invoice;
      if (!inv?.token || inv.token !== tokens[i] || paid(p) || p.invoiceMergeLock || (p.invoiceRef && p.invoiceRef.hostOrderId !== row.id) || p.combinedInvoice || p.combinedInto || ['Cancelled','Rejected','Void','Superseded'].includes(inv.status) || ['Cancelled','Rejected','Pending Approval'].includes(row.status)) throw fail('One invoice is no longer eligible. Refresh and choose unpaid invoices.');
      if (!Number.isSafeInteger(cents(inv.amount)) || cents(inv.amount) <= 0) throw fail('An invoice has an invalid balance.');
      return { row, p, inv, related: [...new Set([row.id, ...(inv.relatedOrderIds || [])].map(String))] };
    });
    const payer = normal(sources[0].inv.billTo || sources[0].p.customerName);
    const email = normal(sources[0].p.email);
    if (!payer || sources.some(s => normal(s.inv.billTo || s.p.customerName) !== payer || (email && s.p.email && normal(s.p.email) !== email))) throw fail('Invoices must have the same payer and matching email when available.');
    const allIds = sources.flatMap(s => s.related);
    if (new Set(allIds).size !== allIds.length || allIds.length > 100) throw fail('These invoices overlap or contain too many bookings.');
    const allRows = new Map(rows.map(r => [String(r.id), r]));
    for (const id of allIds) if (!allRows.has(id)) allRows.set(id, await loadOrder(id));
    for (const s of sources) for (const id of s.related) {
      const r = allRows.get(id), p = r?.payload || {};
      if (!r || paid(p) || p.invoiceMergeLock || ['Cancelled','Rejected','Pending Approval'].includes(r.status) || (id !== String(s.row.id) && p.invoiceRef?.hostOrderId !== s.row.id)) throw fail('A related booking is paid or unavailable.');
    }
    const lock = randomBytes(18).toString('hex');
    // Block checkout on every original record before retiring already-open Stripe sessions.
    for (const id of [...allIds].sort()) {
      const before = allRows.get(id).payload;
      const after = { ...before, invoiceMergeLock: lock };
      await replacePayload(id, before, after);
      locked.set(id, { before, after });
    }
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
    const earliest = Math.min(...[...allRows.values()].map(r => Date.parse(r.created_at || r.payload.invoice?.issuedAt || r.payload.createdAt)).filter(Number.isFinite), Date.now()-86400000);
    const wanted = new Set(allIds);
    for await (const session of stripe.checkout.sessions.list({ limit: 100, created: { gte: Math.floor(earliest/1000)-60 } })) {
      if (!wanted.has(String(session.metadata?.bookingId || session.client_reference_id || ''))) continue;
      if (session.payment_status === 'paid' || session.status === 'complete') throw fail('A selected invoice has a completed or processing Stripe payment. Reconcile that payment before combining.');
      if (session.status === 'open') {
        try { await stripe.checkout.sessions.expire(session.id); }
        catch (_) { const latest = await stripe.checkout.sessions.retrieve(session.id); if (latest.status !== 'expired') throw fail('A payment is in progress. Please try again later.'); }
      }
    }
    const host = sources[0].row.id;
    const token = randomBytes(18).toString('hex'), now = new Date().toISOString();
    const number = 'HHT-INV-' + now.slice(0,10).replace(/-/g,'') + '-' + randomBytes(4).toString('hex').toUpperCase();
    const amount = sources.reduce((n,s)=>n+cents(s.inv.amount),0)/100;
    // Keep the balance of each issued invoice exactly as it was, including custom pricing and discounts.
    const lineItems = sources.map(s => ({ orderId: s.row.id, customerName: s.p.customerName || '', description: (s.inv.number || 'Invoice') + ' — ' + (s.inv.description || 'Booked services'), serviceDate:s.inv.serviceDate || s.p.date || '', pickup:'', delivery:'', amount:cents(s.inv.amount)/100 }));
    const invoice = { number, token, billTo:sources[0].inv.billTo || sources[0].p.customerName, description:'Combined services', amount, subtotal:amount, discount:0, lineItems, relatedOrderIds:allIds, issuedAt:now, updatedAt:now, dueDate:sources.map(s=>s.inv.dueDate).filter(Boolean).sort()[0] || now.slice(0,10), notes:'Includes remaining balances from '+sources.map(s=>s.inv.number).join(', ')+'. Existing discounts are included.', status:'Open' };
    // Retire child links before making the new host payable.
    for (const id of [...allIds.filter(id=>id!==host),host]) {
      const { before, after } = locked.get(id);
      const next = { ...before, paymentStatus:'Invoice sent', invoiceRef:{hostOrderId:host,number,token}, supersededInvoiceTokens:[...new Set([...(before.supersededInvoiceTokens||[]),before.invoice?.token].filter(Boolean))] };
      delete next.invoice; delete next.invoiceMergeLock; delete next.invoiceCheckoutSessionId;
      if (id===host) next.invoice=invoice;
      await replacePayload(id,after,next);completed.set(id,next);
    }
    committed=true;
    return res.status(200).json({url:'https://hustlehall.allmovingparts.com/invoice.html?id='+encodeURIComponent(host)+'&token='+encodeURIComponent(token), amount});
  } catch(error) {
    if(!committed) for(const [id, record] of [...locked].reverse()) {
      try { await replacePayload(id,completed.get(id)||record.after,record.before); } catch (_) { console.error('Invoice merge rollback requires reconciliation',id); }
    }
    console.error('Invoice merge failed:', error.status || error.name);
    return res.status(error.status || 500).json({error:error.status ? error.message : 'Could not safely combine invoices. No payment was initiated. Refresh and try again.'});
  }
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });
  if (!process.env.STRIPE_SECRET_KEY) return res.status(500).json({ error: 'Stripe is not configured yet.' });

  if (req.body?.action === 'merge') return mergeInvoices(req, res);
  try {
    const id = String((req.body && req.body.id) || '').trim();
    const token = String((req.body && req.body.token) || '').trim();
    if (!id || !token) return res.status(400).json({ error: 'A valid invoice is required.' });

    const row = await loadOrder(id);
    if (!row) return res.status(404).json({ error: 'Invoice not found.' });
    const order = row.payload || {};
    const invoice = order.invoice || {};
    if (order.invoiceMergeLock) return res.status(409).json({error:'This invoice is currently being combined. Please try again shortly.'});
    if (order.supersededInvoiceTokens?.includes(token)) return res.status(409).json({error:'This invoice has been combined. Please request the new combined payment link.'});
    if (order.invoiceRef && order.invoiceRef.hostOrderId !== row.id) return res.status(409).json({error:'Please use the combined invoice payment link.'});
    if (!invoice.token || invoice.token !== token) return res.status(404).json({ error: 'Invoice not found.' });
    if (order.paymentStatus === 'Paid' || invoice.status === 'Paid') return res.status(409).json({ error: 'This invoice has already been paid.' });

    const amount = Number(invoice.amount);
    if (!Number.isFinite(amount) || amount < 0.5) return res.status(400).json({ error: 'A valid invoice amount is required.' });

    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
    const invoiceUrl = 'https://hustlehall.allmovingparts.com/invoice.html?id=' + encodeURIComponent(id) + '&token=' + encodeURIComponent(token);
    const rideCount = Array.isArray(invoice.lineItems) && invoice.lineItems.length ? invoice.lineItems.length : 1;
    const description = rideCount > 1
      ? rideCount + ' itemized services'
      : (invoice.description || 'Transportation services');

    const version = createHash('sha256').update(token).digest('hex');
    let previousExpired = null, active = null;
    for await (const prior of stripe.checkout.sessions.list({limit:100,created:{gte:Math.floor(Date.now()/1000)-86400}})) {
      if (prior.metadata?.bookingId !== row.id || prior.metadata?.paymentType !== 'invoice' || prior.metadata?.invoiceNumber !== (invoice.number || '')) continue;
      if (prior.metadata.invoiceVersion && prior.metadata.invoiceVersion !== version) continue;
      if (prior.payment_status === 'paid' || prior.status === 'complete') return res.status(409).json({error:'This invoice has already been paid or is processing.'});
      if (prior.status === 'open' && !active) active=prior;
      if (prior.status === 'expired' && !previousExpired) previousExpired=prior.id;
    }
    const session = active || await stripe.checkout.sessions.create({
      mode: 'payment',
      customer_email: order.email || undefined,
      client_reference_id: row.id,
      line_items: [{
        price_data: {
          currency: 'usd',
          product_data: {
            name: 'Hustle Hall Transport - Invoice ' + (invoice.number || row.id),
            description
          },
          unit_amount: Math.round(amount * 100)
        },
        quantity: 1
      }],
      metadata: {
        bookingId: row.id,
        invoiceNumber: invoice.number || '',
        invoiceVersion: version,
        paymentType: 'invoice',
        rideCount: String(rideCount)
      },
      success_url: invoiceUrl + '&payment=success&session_id={CHECKOUT_SESSION_ID}',
      cancel_url: invoiceUrl + '&payment=cancelled'
    }, { idempotencyKey: 'hht-invoice-'+version+'-'+(previousExpired||'initial') });
    const latest = await loadOrder(id);
    if (latest?.payload?.invoiceMergeLock || latest?.payload?.invoice?.token !== token || paid(latest?.payload || {})) {
      if (session.status === 'open') await stripe.checkout.sessions.expire(session.id);
      return res.status(409).json({error:'This invoice changed. Refresh before paying.'});
    }
    if (session.status !== 'open' || !session.url) return res.status(409).json({error:'This checkout is no longer available. Please contact Hustle Hall.'});
    return res.status(200).json({ url: session.url, sessionId: session.id });
  } catch (error) {
    console.error('Invoice Stripe Checkout error:', error);
    return res.status(500).json({ error: 'Unable to start invoice payment.' });
  }
};
