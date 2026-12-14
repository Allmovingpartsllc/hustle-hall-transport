const Stripe = require('stripe');

const SUPABASE_URL = 'https://ucopmutxwsrgnudsyuhz.supabase.co';

function headers() {
  return {
    apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
    Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
    'Content-Type': 'application/json'
  };
}

async function loadOrder(id) {
  const url = `${SUPABASE_URL}/rest/v1/orders?id=eq.${encodeURIComponent(id)}&select=id,payload`;
  const response = await fetch(url, { headers: headers() });
  if (!response.ok) throw new Error('Could not find the booking to update payment status.');
  const rows = await response.json();
  return rows[0];
}

async function saveOrder(id, payload) {
  const url = `${SUPABASE_URL}/rest/v1/orders?id=eq.${encodeURIComponent(id)}`;
  const update = await fetch(url, {
    method: 'PATCH',
    headers: { ...headers(), Prefer: 'return=minimal' },
    body: JSON.stringify({ payload })
  });
  if (!update.ok) throw new Error('Could not save payment status.');
}

async function updatePaymentStatus(session, paymentStatus) {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY || !session.metadata?.bookingId) return;

  const host = await loadOrder(session.metadata.bookingId);
  if (!host) return;
  const hostPayload = host.payload || {};
  const invoice = hostPayload.invoice || {};
  const combinedInvoice = hostPayload.combinedInvoice || {};
  const isCombinedInvoice = session.metadata?.paymentType === 'combined_invoice'
    && Array.isArray(combinedInvoice.sourceOrderIds)
    && combinedInvoice.sourceOrderIds.length;
  const relatedIds = isCombinedInvoice
    ? combinedInvoice.sourceOrderIds.map(String)
    : (session.metadata?.paymentType === 'invoice' && Array.isArray(invoice.relatedOrderIds) && invoice.relatedOrderIds.length
      ? invoice.relatedOrderIds.map(String)
      : [session.metadata.bookingId]);

  const paidAt = paymentStatus === 'Paid' ? new Date().toLocaleString() : undefined;

  for (const orderId of relatedIds) {
    const row = orderId === host.id ? host : await loadOrder(orderId);
    if (!row) continue;
    const currentPayload = row.payload || {};
    const payload = {
      ...currentPayload,
      paymentStatus,
      stripeSessionId: session.id,
      paidAt
    };

    if (orderId === host.id && isCombinedInvoice && currentPayload.combinedInvoice) {
      payload.combinedInvoice = {
        ...currentPayload.combinedInvoice,
        paymentStatus,
        status: paymentStatus === 'Paid' ? 'Paid' : currentPayload.combinedInvoice.status,
        paidAt: paidAt || currentPayload.combinedInvoice.paidAt,
        stripeSessionId: session.id
      };
    }

    if (orderId === host.id && currentPayload.invoice && session.metadata?.paymentType === 'invoice') {
      payload.invoice = {
        ...currentPayload.invoice,
        status: paymentStatus === 'Paid' ? 'Paid' : currentPayload.invoice.status,
        paidAt: paidAt || currentPayload.invoice.paidAt,
        stripeSessionId: session.id
      };
    }

    if (isCombinedInvoice && currentPayload.combinedInto?.id === combinedInvoice.id) {
      payload.combinedInto = {
        ...currentPayload.combinedInto,
        paymentStatus,
        paidAt: paidAt || currentPayload.combinedInto.paidAt
      };
    }

    if (currentPayload.invoiceRef && session.metadata?.paymentType === 'invoice') {
      payload.invoiceRef = {
        ...currentPayload.invoiceRef,
        paymentStatus,
        paidAt: paidAt || currentPayload.invoiceRef.paidAt
      };
    }

    await saveOrder(orderId, payload);
  }
}


async function sendPaidBookingReceipt(session) {
  if (session.metadata?.paymentType !== 'booking' || !['ride','package'].includes(session.metadata?.serviceType)) return;
  const id = session.metadata.bookingId;
  const row = await loadOrder(id);
  if (!row) throw new Error('Booking not found for paid receipt.');
  const order = row.payload || {};
  if (order.paidReceiptSessionId === session.id) return;
  const email = session.customer_details?.email || session.customer_email || order.email;
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Paid booking has no valid receipt email.');
  if (!process.env.RESEND_API_KEY) throw new Error('Receipt email service is not configured.');
  if (!Number.isInteger(session.amount_total) || session.currency !== 'usd') throw new Error('Invalid receipt amount.');
  const amount = (session.amount_total / 100).toFixed(2);
  const service = session.metadata.serviceType === 'package' ? 'Package delivery' : 'Ride';
  const promo = session.metadata.promoCode || 'None';
  const receipt = 'https://hustlehall.allmovingparts.com/receipt.html?id=' + encodeURIComponent(id);
  const text = [
    'Thank you for paying Hustle Hall Transport.',
    'Booking: ' + id,
    'Service: ' + service,
    'Payment status: Paid',
    'Discount or promotion: ' + promo,
    'Amount paid: (req, res) {
  if (req.method !== 'POST') return res.status(405).send('Method not allowed');
  if (!process.env.STRIPE_SECRET_KEY || !process.env.STRIPE_WEBHOOK_SECRET) return res.status(500).send('Stripe webhook is not configured.');

  try {
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
    const raw = Buffer.isBuffer(req.body) || typeof req.body === 'string' ? req.body : await (async () => {
      const chunks = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      return Buffer.concat(chunks);
    })();
    const event = stripe.webhooks.constructEvent(raw, req.headers['stripe-signature'], process.env.STRIPE_WEBHOOK_SECRET);
    const session = event.data.object;
    if (['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event.type) && session.payment_status === 'paid') {
      await updatePaymentStatus(session, 'Paid');
      await sendPaidBookingReceipt(session);
    }
    if (event.type === 'checkout.session.async_payment_failed') await updatePaymentStatus(event.data.object, 'Payment failed');
    return res.status(200).json({ received: true });
  } catch (error) {
    console.error('Stripe webhook error:', error.message);
    return res.status(400).send('Webhook verification failed.');
  }
};

module.exports.config = { api: { bodyParser: false } };
 + amount + ' USD',
    'Payment reference: ' + session.id,
    'View or print your receipt: ' + receipt,
    'Payment receipt only; service availability and scheduling are subject to your booking status.',
    'Questions? 239-800-1380',
    'Hustle Hard. Deliver Smart.'
  ].join('\n');
  const sent = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + process.env.RESEND_API_KEY,
      'Content-Type': 'application/json',
      'Idempotency-Key': 'hht-paid-receipt/' + session.id
    },
    body: JSON.stringify({
      from: process.env.RESEND_FROM_EMAIL || 'Hustle Hall Transport <notifications@allmovingparts.com>',
      to: [email],
      subject: 'Hustle Hall payment receipt - ' + id,
      text
    })
  });
  if (!sent.ok) throw new Error('Receipt email provider returned ' + sent.status);
  const latest = await loadOrder(id);
  if (!latest) throw new Error('Booking missing after receipt send.');
  await saveOrder(id, { ...latest.payload, paidReceiptSessionId: session.id, paidReceiptSentAt: new Date().toISOString() });
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).send('Method not allowed');
  if (!process.env.STRIPE_SECRET_KEY || !process.env.STRIPE_WEBHOOK_SECRET) return res.status(500).send('Stripe webhook is not configured.');

  try {
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
    const event = stripe.webhooks.constructEvent(req.body, req.headers['stripe-signature'], process.env.STRIPE_WEBHOOK_SECRET);
    if (event.type === 'checkout.session.completed') await updatePaymentStatus(event.data.object, 'Paid');
    if (event.type === 'checkout.session.async_payment_succeeded') await updatePaymentStatus(event.data.object, 'Paid');
    if (event.type === 'checkout.session.async_payment_failed') await updatePaymentStatus(event.data.object, 'Payment failed');
    return res.status(200).json({ received: true });
  } catch (error) {
    console.error('Stripe webhook error:', error.message);
    return res.status(400).send('Webhook verification failed.');
  }
};

module.exports.config = { api: { bodyParser: false } };
