const Stripe = require('stripe');

const PROMO_MINIMUM_SUBTOTAL = 15;
const PROMO_CODES = {
  WELCOME10: { type: 'percent', value: 10, maxDiscount: 5 },
  LOCAL5: { type: 'fixed', value: 5, minimumSubtotal: 15 },
  SCHOOL: { type: 'percent', value: 30, maxDiscount: 5, service: 'ride' },
  TKA: { type: 'percent', value: 45 },
};

function isTuesdayFiveEligible(order) {
  if (order.service !== 'ride' || (order.rideType && order.rideType !== 'single')) return false;
  const miles = Math.max(0, Number(order.miles) || 0);
  if (!order.date || !order.time || miles <= 0 || miles > 15) return false;
  const date = new Date(order.date + 'T12:00:00');
  if (Number.isNaN(date.getTime()) || date.getDay() !== 2) return false;
  const parts = String(order.time).split(':').map(Number);
  const pickupMinutes = (parts[0] * 60) + parts[1];
  return pickupMinutes >= (14 * 60) && pickupMinutes <= (17 * 60);
}


function coordinatePair(lat, lon) {
  const isCoordinate = value => (typeof value === 'string' && value.trim() !== '') || typeof value === 'number';
  if (!isCoordinate(lat) || !isCoordinate(lon)) return null;
  const latitude = Number(lat), longitude = Number(lon);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude)>90 || Math.abs(longitude)>180) return null;
  return latitude + ',' + longitude;
}
function isMultiStopEligible(order) {
  if (order.service !== 'ride' || !(Number(order.miles)>0) || !Array.isArray(order.stops) || !order.stops.length || order.stops.length>8) return false;
  if (!String(order.pickup || '').trim() || !String(order.delivery || '').trim()) return false;
  const pickup=coordinatePair(order.pickupLat,order.pickupLon);
  const destination=coordinatePair(order.deliveryLat,order.deliveryLon);
  if (!pickup || !destination) return false;
  const stops=order.stops.map(stop => stop && typeof stop.address==='string' && stop.address.trim() ? coordinatePair(stop.lat,stop.lon) : null);
  return stops.every(Boolean) && stops.some(stop=>stop!==pickup && stop!==destination);
}

function calculatePromoDiscount(order, subtotal) {
  if (isMultiStopEligible(order)) return Math.round(subtotal * 20) / 100;
  if (isTuesdayFiveEligible(order)) return Math.max(0, subtotal - 5);

  const code = String(order.promoCode || '').trim().toUpperCase();
  // Preserve the agreed total of orders created before the automatic offer was removed.
  if (code === 'AUTO20') return subtotal * 0.2;
  if (!code || code === 'TUESDAY5') return 0;

  const promo = PROMO_CODES[code];
  if (!promo || (promo.service && promo.service !== order.service)) return 0;

  const minimum = Math.max(PROMO_MINIMUM_SUBTOTAL, promo.minimumSubtotal || 0);
  if (subtotal < minimum) return 0;

  const rawDiscount = promo.type === 'percent'
    ? subtotal * (promo.value / 100)
    : promo.value;

  return Math.min(subtotal, promo.maxDiscount ?? rawDiscount, rawDiscount);
}

function calculateCombinedInvoiceTotal(order) {
  const items = Array.isArray(order.combinedInvoice?.items) ? order.combinedInvoice.items : [];
  if (!items.length) throw new Error('A combined invoice must include at least one service.');
  const total = items.reduce((sum, item) => sum + Math.max(0, Number(item.total) || 0), 0);
  if (!Number.isFinite(total) || total < 0.5) throw new Error('A valid combined invoice amount is required.');
  return total;
}

function calculateTotal(order) {
  if (Array.isArray(order.combinedInvoice?.items) && order.combinedInvoice.items.length) {
    return calculateCombinedInvoiceTotal(order);
  }
  const miles = Math.max(0, Number(order.miles) || 0);

  if (order.service === 'package') {
    const prices = { small: 5, medium: 10, large: 20, extraLarge: 50 };
    const base = prices[order.size || order.packageSize] || prices.small;
    const additionalMiles = Math.max(0, miles - 20);
    const surcharge = miles > 20 ? 10 + (additionalMiles * 0.35) : 0;
    const subtotal = base + surcharge;
    return Math.max(0, subtotal - calculatePromoDiscount(order, subtotal));
  }

  if (order.rideType === 'multi' || order.quotePending || order.preApprovalEstimate) {
    throw new Error('Multi-day ride requests must be approved before payment.');
  }

  const legFare = (legMiles, legMinutes) => {
    const base = 3;
    const mileage = Math.min(legMiles, 20) * 0.85 + Math.max(0, legMiles - 20) * 0.75;
    return Math.max(5, base + mileage + legMinutes * 0.12);
  };

  let subtotal;
  if (order.rideType === 'round') {
    const outboundMiles = Number(order.outboundMiles);
    const outboundMinutes = Number(order.outboundMinutes);
    const returnMiles = Number(order.returnMiles);
    const returnMinutes = Number(order.returnMinutes);
    const departure = Date.parse(`${order.date || ''}T${order.time || ''}`);
    const returnPickup = Date.parse(`${order.returnDate || ''}T${order.returnTime || ''}`);
    if (![outboundMiles, outboundMinutes, returnMiles, returnMinutes].every(value => Number.isFinite(value) && value > 0)
      || !Number.isFinite(departure) || !Number.isFinite(returnPickup)
      || returnPickup < departure + outboundMinutes * 60000) {
      throw new Error('A complete round-trip route and return pickup after the outbound arrival are required.');
    }
    subtotal = legFare(outboundMiles, outboundMinutes) + legFare(returnMiles, returnMinutes);
  } else {
    const minutes = Math.max(0, Number(order.minutes) || 0);
    subtotal = legFare(miles, minutes);
  }

  return Math.max(0, subtotal - calculatePromoDiscount(order, subtotal));
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });
  if (!process.env.STRIPE_SECRET_KEY) return res.status(500).json({ error: 'Stripe is not configured yet.' });

  try {
    const { order } = req.body || {};
    const isCombinedInvoice = Boolean(order?.combinedInvoice && Array.isArray(order.combinedInvoice.items) && order.combinedInvoice.items.length);
    if (!order || !order.id || (!['ride', 'package'].includes(order.service) && !isCombinedInvoice)) {
      return res.status(400).json({ error: 'A valid booking is required.' });
    }

    // An individually invoiced or merged booking must be paid through its invoice, not a second checkout.
    const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!key) return res.status(503).json({error:'Booking payment service is unavailable.'});
    const lookup=async()=>{
      const response=await fetch('https://ucopmutxwsrgnudsyuhz.supabase.co/rest/v1/orders?id=eq.'+encodeURIComponent(order.id)+'&select=payload',{headers:{apikey:key,Authorization:'Bearer '+key}});
      if(!response.ok)throw new Error('Could not verify booking payment status.');
      return (await response.json())[0]?.payload;
    };
    const blocked=p=>p&&(p.invoiceMergeLock||p.invoiceRef||p.invoice?.token||p.paymentStatus==='Paid');
    if(blocked(await lookup()))return res.status(409).json({error:'This booking has an invoice or has already been paid. Use the invoice payment link.'});
    const amount = Number(calculateTotal(order).toFixed(2));
    if (!Number.isFinite(amount) || amount < 0.5) {
      return res.status(400).json({ error: 'A valid booking amount is required.' });
    }

    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
    const serviceName = isCombinedInvoice
      ? 'Combined Invoice ' + (order.combinedInvoice.id || order.id)
      : (order.service === 'package' ? 'Package Delivery' : 'Ride');
    const receiptUrl = 'https://hustlehall.allmovingparts.com/receipt.html?id=' + encodeURIComponent(order.id);

    const session = await stripe.checkout.sessions.create({
      integration_identifier: 'hht_combined_invoice_' + Math.random().toString(36).slice(2, 10),
      mode: 'payment',
      customer_email: order.email || undefined,
      client_reference_id: order.id,
      line_items: [{
        price_data: {
          currency: 'usd',
          product_data: { name: `AllMovingParts LLC - ${serviceName}` },
          unit_amount: Math.round(amount * 100)
        },
        quantity: 1
      }],
      metadata: {
        bookingId: order.id,
        customerName: order.customerName || '',
        serviceType: order.service,
        paymentType: isCombinedInvoice ? 'combined_invoice' : 'booking',
        combinedInvoiceId: isCombinedInvoice ? (order.combinedInvoice.id || '') : '',
        promoCode: isCombinedInvoice ? (order.promoCode || '') : (isMultiStopEligible(order) ? 'MULTISTOP20' : isTuesdayFiveEligible(order) ? 'TUESDAY5' : (order.promoCode || '')),
        bookingTotal: (isCombinedInvoice ? amount : Number(order.total || 0)).toFixed(2),
        chargedTotal: amount.toFixed(2)
      },
      success_url: receiptUrl + '&payment=success&session_id={CHECKOUT_SESSION_ID}',
      cancel_url: receiptUrl + '&payment=cancelled'
    });

    if(blocked(await lookup())){await stripe.checkout.sessions.expire(session.id);return res.status(409).json({error:'This booking now has an invoice. Use the invoice payment link.'});}
    return res.status(200).json({ url: session.url, sessionId: session.id });
  } catch (error) {
    console.error('Stripe Checkout error:', error);
    return res.status(500).json({ error: error.message || 'Unable to start Stripe Checkout.' });
  }
};
