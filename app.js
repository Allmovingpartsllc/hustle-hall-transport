/**
 * Shared site behavior. Future booking, receipt, tracking, admin, and driver
 * pages can use this file for common navigation and UI helpers.
 */
const hhtSupabaseReady = new Promise((resolve, reject) => {
  const finish = () => resolve(window.supabase.createClient(
    'https://ucopmutxwsrgnudsyuhz.supabase.co',
    'sb_publishable_u4DgPycwqc7FCTjB6_0UYg_1Q5dcNaw'
  ));
  if (window.supabase) { finish(); return; }
  const script = document.createElement('script');
  script.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2';
  script.onload = finish;
  script.onerror = () => reject(new Error('The secure account service could not be reached.'));
  document.head.append(script);
});
const menuButton = document.querySelector('.menu-toggle');
const mainNavigation = document.querySelector('.main-nav');

if (menuButton && mainNavigation) {
  menuButton.addEventListener('click', () => {
    const isOpen = mainNavigation.classList.toggle('is-open');
    menuButton.setAttribute('aria-expanded', String(isOpen));
    menuButton.querySelector('.sr-only').textContent = isOpen ? 'Close menu' : 'Open menu';
  });

  mainNavigation.querySelectorAll('a').forEach((link) => {
    link.addEventListener('click', () => {
      mainNavigation.classList.remove('is-open');
      menuButton.setAttribute('aria-expanded', 'false');
      menuButton.querySelector('.sr-only').textContent = 'Open menu';
    });
  });
}

const HHT_ORDERS = 'hht-orders';
const PRICES = { small: 5, medium: 10, large: 20, extraLarge: 50 };
const PROMO_MINIMUM_SUBTOTAL = 15;
const RIDE_BASE_FARE = 3;
const PROMO_CODES = {
  MULTISTOP20: { type: 'percent', value: 20, service: 'ride', label: '20% off eligible multi-stop rides' },
  WELCOME10: { type: 'percent', value: 10, maxDiscount: 5, label: '10% off, up to $5' },
  LOCAL5: { type: 'fixed', value: 5, minimumSubtotal: 15, label: '$5 off orders of $15 or more' },
  SCHOOL: { type: 'percent', value: 30, maxDiscount: 5, service: 'ride', allowMultiRide: true, label: '30% off rides, up to $5 per ride' },
  TKA: { type: 'percent', value: 45, allowMultiRide: true, label: '45% off eligible orders, including multi-day rides' },
  TUESDAY5: { type: 'special', service: 'ride', label: '$5 one-way rides on Tuesdays from 2 PM to 5 PM, up to 15 miles' }
};

function isTuesdayFiveEligible(form) {
  if (form.dataset.service !== 'ride' || form.elements.rideType?.value !== 'single') return false;
  const miles = Math.max(0, Number(form.elements.miles?.value || 0));
  const dateValue = form.elements.date?.value;
  const timeValue = form.elements.time?.value;
  if (!dateValue || !timeValue || miles <= 0 || miles > 15) return false;
  const date = new Date(`${dateValue}T12:00:00`);
  if (Number.isNaN(date.getTime()) || date.getDay() !== 2) return false;
  const [hour, minute] = timeValue.split(':').map(Number);
  const pickupMinutes = (hour * 60) + minute;
  return pickupMinutes >= (14 * 60) && pickupMinutes <= (17 * 60);
}
const statuses = ['Requested', 'Pending Approval', 'Accepted', 'Rejected', 'Cancelled', 'Driver Assigned', 'Driver En Route', 'Picked Up', 'In Transit', 'Delivered', 'Completed'];
const readOrders = () => JSON.parse(localStorage.getItem(HHT_ORDERS) || '[]');
const saveOrders = (orders) => localStorage.setItem(HHT_ORDERS, JSON.stringify(orders));
const money = (value) => `${Number(value || 0).toFixed(2)}`;

function calculatePromo(form, subtotal, options = {}) {
  const enteredCode = String(form.elements.promoCode?.value || '').trim().toUpperCase();
  const validRideRoute = form.dataset.service === 'ride' && Number(form.elements.miles?.value || 0) > 0;
  const tuesdayFiveEligible = validRideRoute && isTuesdayFiveEligible(form);
  const stops = [...form.querySelectorAll('[data-stop-address]')];
  const routeFields = [form.elements.pickup, ...stops, form.elements.delivery];
  const eligibleStops = validRideRoute && stops.length > 0 && routeFields.every(field => field?.value.trim() && field.dataset.lat && field.dataset.lon) && stops.some(stop => ![form.elements.pickup, form.elements.delivery].some(endpoint => endpoint.dataset.lat === stop.dataset.lat && endpoint.dataset.lon === stop.dataset.lon));
  let code = eligibleStops ? 'MULTISTOP20' : tuesdayFiveEligible ? 'TUESDAY5' : enteredCode;
  const message = form.querySelector('[data-promo-message]');
  const discountRow = form.querySelector('[data-promo-discount-row]');
  const discountValue = form.querySelector('[data-promo-discount]');
  const promo = PROMO_CODES[code];
  const isMultiRide = form.dataset.service === 'ride' && form.elements.rideType?.value === 'multi';
  let discount = 0;
  let accepted = false;
  let pending = false;
  let messageText = '';
  const hasEligibleSubtotal = Number.isFinite(subtotal) && subtotal > 0;
  const isMultiRideReady = !isMultiRide || Number(options.multiRideCount || 0) > 0;
  if (!hasEligibleSubtotal || (form.dataset.service === 'ride' && (!validRideRoute || !isMultiRideReady))) {
    messageText = 'Enter a valid route and required trip details to unlock eligible promotions.';
  } else if (code === 'MULTISTOP20') {
    if (eligibleStops) {
      discount = Math.round(subtotal * 20) / 100;
      accepted = true;
      messageText = '20% multi-stop discount applied automatically. Other promotions cannot be combined with this offer.';
    } else {
      messageText = 'The 20% discount requires a valid additional stop.';
    }
  } else if (code === 'TUESDAY5') {
    if (tuesdayFiveEligible) {
      discount = Math.max(0, subtotal - 5);
      accepted = true;
      messageText = 'TUESDAY5 applied automatically: this eligible Tuesday ride is $5.';
    } else {
      messageText = 'TUESDAY5 applies automatically to one-way Tuesday rides with pickup from 2 PM to 5 PM and a route of 15 miles or less.';
    }
  } else if (code && !promo) {
    messageText = 'That promo code is not available. You can continue without it.';
  } else if (promo?.service && promo.service !== form.dataset.service) {
    messageText = 'This promo applies to rides only.';
  } else if (isMultiRide && code && !promo?.allowMultiRide) {
    messageText = 'Only the SCHOOL promo can be applied to a multi-day ride request.';
  } else if (isMultiRide && promo?.allowMultiRide && subtotal >= Math.max(PROMO_MINIMUM_SUBTOTAL, promo?.minimumSubtotal || 0)) {
    const multiRideCount = Math.max(1, Number(options.multiRideCount || 1));
    const rawDiscount = subtotal * (promo.value / 100);
    const perRideCap = promo.maxDiscount || rawDiscount;
    discount = Math.min(subtotal, rawDiscount, perRideCap * multiRideCount);
    accepted = true;
    messageText = subtotal > 0
      ? `${code} applied to your pre-approval estimate: ${promo.label}.`
      : `${code} will be included once your route and service dates are entered.`;
  } else if (code && subtotal < Math.max(PROMO_MINIMUM_SUBTOTAL, promo?.minimumSubtotal || 0)) {
    messageText = `Promo codes require a minimum order of ${money(Math.max(PROMO_MINIMUM_SUBTOTAL, promo?.minimumSubtotal || 0))} before discounts.`;
  } else if (promo) {
    const rawDiscount = promo.type === 'percent' ? subtotal * (promo.value / 100) : promo.value;
    discount = Math.min(subtotal, rawDiscount, promo.maxDiscount ?? rawDiscount);
    accepted = true;
    messageText = `${code} applied: ${promo.label}.`;
  }
  // Guard against malformed amounts or future promo configuration changes.
  discount = Number.isFinite(discount) ? Math.max(0, Math.min(subtotal, discount)) : 0;
  if (message) {
    message.textContent = messageText;
    message.classList.toggle('is-error', Boolean(code && !accepted));
    message.classList.toggle('is-success', accepted);
  }
  if (discountRow) discountRow.hidden = !discount;
  if (discountValue) discountValue.textContent = `-${money(discount)}`;
  return { promoCode: accepted ? code : '', promoDiscount: discount, promoLabel: accepted ? (PROMO_CODES[code]?.label || '') : '', promoPending: pending, autoPromo: accepted && (code === 'TUESDAY5' || code === 'MULTISTOP20') };
}
const makeId = () => `HHT-${new Date().toISOString().slice(0, 10).replaceAll('-', '')}-${String(Date.now()).slice(-5)}`;

async function sendOrderNotification(order, event = 'booking') {
  const response = await fetch('/api/send-booking-email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ order, event })
  });
  if (!response.ok) throw new Error('Email notification could not be sent.');
}

async function startStripeCheckout(order) {
  const response = await fetch('/api/create-checkout-session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ order })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.url) throw new Error(data.error || 'Stripe Checkout could not be started.');
  window.location.assign(data.url);
}

async function checkRideAvailability(order) {
  if (order.quotePending) return { requiresApproval: true, reason: 'Multi-day ride requests require approval.' };
  try {
    const response = await fetch('/api/check-booking-availability', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ order })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Availability could not be checked.');
    return result;
  } catch (error) {
    console.warn('Ride availability check unavailable.', error);
    return {
      requiresApproval: true,
      reason: 'Automatic availability check was unavailable, so this ride needs manual approval.'
    };
  }
}

function calculatePackage(form) {
  const size = form.elements.packageSize?.value || 'small';
  const base = PRICES[size];
  const miles = Number(form.elements.miles?.value || 0);
  const additionalMiles = Math.max(0, miles - 20);
  const surcharge = miles > 20 ? 10 + (additionalMiles * 0.35) : 0;
  const subtotal = base + surcharge;
  const promo = calculatePromo(form, subtotal);
  const total = Math.max(0, subtotal - promo.promoDiscount);
  form.querySelector('[data-base-price]').textContent = money(base);
  form.querySelector('[data-surcharge]').textContent = money(surcharge);
  form.querySelector('[data-total]').textContent = money(total);
  return { base, miles, additionalMiles, surcharge, subtotal, total, size, ...promo };
}

function calculateRide(form) {
  const isMultiRide = form.elements.rideType?.value === 'multi';
  const isRoundTrip = form.elements.rideType?.value === 'round';
  if (isMultiRide) {
    const startDate = form.elements.startDate?.value;
    const endDate = form.elements.endDate?.value;
    const start = startDate ? new Date(`${startDate}T12:00:00`) : null;
    const end = endDate ? new Date(`${endDate}T12:00:00`) : null;
    const serviceDays = start && end && end >= start ? Math.floor((end - start) / 86400000) + 1 : null;
    const ridesPerDay = Math.max(1, Math.min(2, Number(form.elements.ridesPerDay?.value || 1)));
    const estimatedRideCount = serviceDays ? serviceDays * ridesPerDay : 0;
    const miles = Math.max(0, Number(form.elements.miles?.value || 0));
    const minutes = Math.max(0, Number(form.elements.minutes?.value || 0));
    const minimumFare = 5;
    const base = RIDE_BASE_FARE;
    const firstTierMiles = Math.min(miles, 20);
    const longTripMiles = Math.max(0, miles - 20);
    const mileCharge = (firstTierMiles * 0.85) + (longTripMiles * 0.75);
    const minuteCharge = minutes * 0.12;
    const perRideEstimate = Math.max(minimumFare, base + mileCharge + minuteCharge);
    const subtotal = estimatedRideCount ? perRideEstimate * estimatedRideCount : 0;
    const promo = calculatePromo(form, subtotal, { multiRideCount: estimatedRideCount });
    const total = Math.max(0, subtotal - promo.promoDiscount);
    form.querySelector('[data-ride-base]').textContent = money(base);
    form.querySelector('[data-mile-charge]').textContent = `${money(mileCharge)} / ride`;
    form.querySelector('[data-minute-charge]').textContent = estimatedRideCount ? `${estimatedRideCount} rides (${serviceDays} days × ${ridesPerDay} ride${ridesPerDay === 1 ? '' : 's'}/day)` : 'Select service dates';
    form.querySelector('[data-ride-total]').textContent = estimatedRideCount ? money(total) : 'Select dates';
    form.querySelector('.quote-total span')?.replaceChildren('Pre-approval estimate');
    return { base, minimumFare, miles, minutes, firstTierMiles, longTripMiles, mileCharge, minuteCharge, perRideEstimate, estimatedRideCount, ridesPerDay, surcharge: 0, subtotal, total, quotePending: true, preApprovalEstimate: true, serviceDays, ...promo };
  }
  const miles = Math.max(0, Number(form.elements.miles?.value || 0));
  const minutes = Math.max(0, Number(form.elements.minutes?.value || 0));
  const minimumFare = 5;
  const base = RIDE_BASE_FARE;
  const firstTierMiles = Math.min(miles, 20);
  const longTripMiles = Math.max(0, miles - 20);
  const mileCharge = (firstTierMiles * 0.85) + (longTripMiles * 0.75);
  const minuteCharge = minutes * 0.12;
  const outboundFare = Math.max(minimumFare, base + mileCharge + minuteCharge);
  const returnMiles = isRoundTrip ? Math.max(0, Number(form.dataset.returnMiles || 0)) : 0;
  const returnMinutes = isRoundTrip ? Math.max(0, Number(form.dataset.returnMinutes || 0)) : 0;
  const returnMileCharge = Math.min(returnMiles, 20) * 0.85 + Math.max(0, returnMiles - 20) * 0.75;
  const returnMinuteCharge = returnMinutes * 0.12;
  const returnFare = isRoundTrip && returnMiles > 0 ? Math.max(minimumFare, base + returnMileCharge + returnMinuteCharge) : 0;
  const outboundStart = Date.parse(`${form.elements.date?.value || ''}T${form.elements.time?.value || ''}`);
  const returnStart = Date.parse(`${form.elements.returnDate?.value || ''}T${form.elements.returnTime?.value || ''}`);
  const returnReady = !isRoundTrip || (returnMiles > 0 && Number.isFinite(outboundStart) && Number.isFinite(returnStart)
    && returnStart >= outboundStart + minutes * 60000);
  const subtotal = returnReady ? outboundFare + returnFare : 0;
  const promo = calculatePromo(form, subtotal);
  const total = Math.max(0, subtotal - promo.promoDiscount);
  form.querySelector('[data-ride-base]').textContent = money(base * (isRoundTrip ? 2 : 1));
  form.querySelector('[data-mile-charge]').textContent = money(mileCharge + returnMileCharge);
  form.querySelector('[data-minute-charge]').textContent = money(minuteCharge + returnMinuteCharge);
  form.querySelector('[data-ride-total]').textContent = returnReady ? money(total) : 'Calculate return';
  form.querySelector('.quote-total span')?.replaceChildren(isRoundTrip ? 'Round-trip estimate' : 'Estimated fare');
  const returnEstimate = form.querySelector('[data-return-estimate]');
  if (returnEstimate) {
    returnEstimate.hidden = !isRoundTrip;
    returnEstimate.textContent = isRoundTrip ? (returnMiles > 0 ? `Outbound: ${money(outboundFare)} · Return: ${money(returnFare)} before discounts` : 'Enter your return date and time, then calculate the route.') : '';
  }
  return { base: base * (isRoundTrip ? 2 : 1), minimumFare, miles: miles + returnMiles, minutes: minutes + returnMinutes, outboundMiles: miles, outboundMinutes: minutes, returnMiles, returnMinutes, firstTierMiles, longTripMiles, mileCharge: mileCharge + returnMileCharge, minuteCharge: minuteCharge + returnMinuteCharge, outboundFare, returnFare, isRoundTrip, surcharge: 0, subtotal, total, quotePending: false, preApprovalEstimate: false, ...promo };
}

function addSchedulingFields() {
  document.querySelectorAll('[data-booking-form]').forEach((form) => {
    const service = form.dataset.service;
    const detailsHeading = service === 'package' ? 'Pickup & delivery' : 'Trip details';
    const detailsSection = Array.from(form.querySelectorAll('section')).find((section) => section.querySelector('h2')?.textContent.trim() === detailsHeading);
    const grid = detailsSection?.querySelector('.form-grid');
    if (!grid) return;
    if (service === 'package' && !form.elements.date) {
      grid.insertAdjacentHTML('beforeend', '<label>Pickup date<input name="date" type="date" required></label><label>Pickup time<input name="time" type="time" required></label>');
    }
    if (!form.elements.dropoffTime) {
      grid.insertAdjacentHTML('beforeend', '<label>Preferred drop-off time (optional)<input name="dropoffTime" type="time"></label>');
    }
    if (service === 'package' && !form.querySelector('.package-mileage-disclaimer')) {
      form.querySelector('.quote-card')?.insertAdjacentHTML('beforeend', '<p class="package-mileage-disclaimer"><strong>Distance pricing disclaimer:</strong> Package delivery prices include the selected package rate. Deliveries over 20 miles include a $10 distance surcharge, plus $0.35 for each additional mile after the first 20 miles. Final pricing will be confirmed before pickup. Additional charges may apply for oversized, heavy, fragile, or special-handling items.</p>');
    }
  });
}

addSchedulingFields();

document.querySelector('[data-service="ride"] .quote-card p:last-child')?.replaceChildren('No surge pricing. $3 base plus $0.85/mile for the first 20 miles, $0.75/mile after that, and $0.12/minute ($5 minimum before discounts). Tolls and route changes can affect the quote.');

function addPaymentFields() {
  document.querySelectorAll('[data-booking-form]').forEach((form) => {
    if (form.elements.paymentMethod) return;
    form.querySelector('.quote-card')?.insertAdjacentHTML('afterend', `<section class="payment-section"><h2>How would you like to pay?</h2><div class="form-grid"><label>Payment method<select name="paymentMethod" required><option value="Stripe">Pay online with Stripe</option><option value="Pay in Person">Pay in person</option></select></label></div><p class="payment-disclaimer"><strong>Payment notice:</strong> All payments are upfront.</p></section>`);
  });
}

addPaymentFields();

function addPromoFields() {
  document.querySelectorAll('[data-booking-form]').forEach((form) => {
    if (form.elements.promoCode) return;
    form.querySelector('.quote-card')?.insertAdjacentHTML('beforebegin', '<section class="promo-section"><h2>Promo code (optional)</h2><div class="form-grid"><label class="form-wide">Enter a promo code (optional)<input name="promoCode" autocomplete="off" autocapitalize="characters"></label></div><p>No code? Leave this blank and continue to payment.</p><p class="promo-auto-note">Tuesday special: eligible one-way rides scheduled Tuesday from 2 PM to 5 PM, up to 15 miles, are automatically reduced to $5. No code entry is required.</p><p class="promo-message" data-promo-message aria-live="polite"></p></section>');
    if (form.dataset.service !== 'ride') form.querySelector('.promo-auto-note')?.remove();
    form.querySelector('.quote-total')?.insertAdjacentHTML('beforebegin', '<div class="quote-row" data-promo-discount-row hidden><span>Promo discount</span><strong data-promo-discount>-$0.00</strong></div>');
  });
}

addPromoFields();

function setupMultiRideBooking(form) {
  if (form.dataset.service !== 'ride' || !form.elements.rideType) return;
  const rideType = form.elements.rideType;
  const multiFields = form.querySelector('[data-multi-ride-fields]');
  const roundFields = form.querySelector('[data-round-trip-fields]');
  const routeTools = form.querySelector('.route-tools');
  const routeMap = form.querySelector('[data-route-map]');
  const distanceLabel = form.elements.miles?.closest('label');
  const timeLabel = form.elements.minutes?.closest('label');
  const paymentSection = form.querySelector('.payment-section');
  const paymentNotice = form.querySelector('.payment-disclaimer');
  const quoteText = form.querySelector('.quote-card p:last-child');
  const refresh = () => {
    const isMultiRide = rideType.value === 'multi';
    multiFields.hidden = !isMultiRide;
    const isRoundTrip = rideType.value === 'round';
    if (roundFields) {
      roundFields.hidden = !isRoundTrip;
      roundFields.querySelectorAll('input').forEach(field => { field.disabled = !isRoundTrip; field.required = isRoundTrip; });
      if (isRoundTrip && !form.elements.returnDate.value && form.elements.date?.value) form.elements.returnDate.value = form.elements.date.value;
    }
    if (form.dataset.lastRideType !== rideType.value) {
      delete form.dataset.returnMiles; delete form.dataset.returnMinutes;
      form.dataset.lastRideType = rideType.value;
      if (form.elements.miles) form.elements.miles.value = 0;
      if (form.elements.minutes) form.elements.minutes.value = 0;
    }
    multiFields.querySelectorAll('input, textarea, select').forEach((field) => {
      field.disabled = !isMultiRide;
      field.required = isMultiRide && field.name !== 'multiRideDetails';
    });
    const ridesPerDay = Math.max(1, Math.min(2, Number(form.elements.ridesPerDay?.value || 1)));
    for (const name of ['date', 'time', 'dropoffTime']) {
      const field = form.elements[name]; if (!field) continue;
      field.disabled = isMultiRide || name === 'dropoffTime';
      field.required = !isMultiRide && name !== 'dropoffTime';
      field.closest('label').hidden = field.disabled;
    }
    const secondRideTimeLabel = form.querySelector('[data-second-daily-ride-time]');
    if (secondRideTimeLabel) secondRideTimeLabel.hidden = !isMultiRide || ridesPerDay !== 2;
    if (form.elements.dailyEndTime) {
      form.elements.dailyEndTime.disabled = !isMultiRide || ridesPerDay !== 2;
      form.elements.dailyEndTime.required = isMultiRide && ridesPerDay === 2;
      if (ridesPerDay !== 2) form.elements.dailyEndTime.value = '';
    }
    [distanceLabel, timeLabel, routeTools, routeMap].filter(Boolean).forEach((element) => {
      element.hidden = false;
    });
    if (form.elements.miles) { form.elements.miles.disabled = false; distanceLabel.hidden = true; }
    if (form.elements.minutes) { form.elements.minutes.disabled = false; timeLabel.hidden = true; }
    if (paymentSection) paymentSection.hidden = isMultiRide;
    if (paymentNotice) paymentNotice.hidden = isMultiRide;
    const promoSection = form.querySelector('.promo-section');
    if (promoSection) promoSection.hidden = false;
    if (form.elements.promoCode) { form.elements.promoCode.disabled = false; form.elements.promoCode.required = false; form.elements.promoCode.setCustomValidity(''); }
    if (form.elements.paymentMethod) form.elements.paymentMethod.disabled = isMultiRide;
    form.querySelector('.quote-total span')?.replaceChildren(isMultiRide ? 'Pre-approval estimate' : 'Estimated fare');
    quoteText.textContent = isRoundTrip
      ? 'Round trips include two separately calculated legs, with a $3 base fare per leg. Select your return date and pickup time. Enter a promo code to see any eligible discount.'
      : isMultiRide
      ? 'Choose whether you need one ride per service day or two rides per service day. Your pre-approval estimate is calculated using the number of service days multiplied by your selected rides per day. We will confirm availability and the final schedule before payment; route changes, added stops, tolls, or schedule changes may change the final price.'
      : 'No surge pricing. $3 base plus $0.85/mile for the first 20 miles, $0.75/mile after that, and $0.12/minute ($5 minimum before discounts). Tolls and route changes can affect the quote.';
    calculateRide(form);
  };
  rideType.addEventListener('change', refresh);
  form.elements.ridesPerDay?.addEventListener('change', refresh);
  form.elements.date?.addEventListener('change', () => { if (rideType.value === 'round' && form.elements.returnDate && !form.elements.returnDate.value) form.elements.returnDate.value = form.elements.date.value; });
  [form.elements.returnDate, form.elements.returnTime].filter(Boolean).forEach(field => field.addEventListener('change', () => calculateRide(form)));
  refresh();
}

document.querySelectorAll('[data-booking-form]').forEach((form) => setupMultiRideBooking(form));


/* Guided booking: keep every existing field and business rule, but present one step at a time. */
function setupGuidedBooking(form) {
  const steps = Array.from(form.querySelectorAll(':scope > section:not(.promo-section):not(.payment-section), :scope > .quote-card'));
  if (steps.length !== 5) return;
  const review = steps[4];
  if (form.elements.promoCode) { form.elements.promoCode.required = false; form.elements.promoCode.setCustomValidity(''); }
  const optionalPromo = form.querySelector('.promo-section');
  if (optionalPromo) { const details = document.createElement('details'); const summary = document.createElement('summary'); summary.textContent = 'Have a promo code? (optional)'; details.append(summary); for (const child of [...optionalPromo.children]) { if (child.tagName !== 'H2') details.append(child); else child.remove(); } optionalPromo.append(details); }
  const extras = [form.querySelector('.promo-section'), form.querySelector('.payment-section'), form.querySelector('.booking-submit-note'), form.querySelector(':scope > label.check'), form.querySelector(':scope > button[type="submit"]')].filter(Boolean);
  const submit = form.querySelector(':scope > button[type="submit"]');
  const panel = document.createElement('div');
  panel.className = 'guided-progress';
  panel.innerHTML = '<p aria-live="polite" data-guide-status></p><progress max="5" value="1" style="width:100%;accent-color:#bf1c60"></progress>';
  form.prepend(panel);
  const nav = document.createElement('div');
  nav.className = 'guided-nav';
  nav.innerHTML = '<button type="button" class="button button-secondary" data-guide-back>Back</button><button type="button" class="button button-primary" data-guide-next>Next</button>';
  form.append(nav);
  const back = nav.querySelector('[data-guide-back]'), next = nav.querySelector('[data-guide-next]');
  let current = 0;
  const style = document.createElement('style');
  style.textContent = '.booking-form [data-guide-off]{display:none!important}.guided-nav{display:flex;gap:12px;flex-wrap:wrap}.guided-nav .button{flex:1;min-height:48px}.guided-progress{padding:12px 0}.guided-progress p{font-weight:700;margin:0 0 8px}.booking-form [data-guide-off] [hidden]{display:none!important}';
  document.head.append(style);
  const show = (index, focus = true) => {
    current = index;
    steps.forEach((step,i) => {step.toggleAttribute('data-guide-off',i!==index);step.inert=i!==index;});
    extras.forEach(el=>{el.toggleAttribute('data-guide-off',index!==4);el.inert=index!==4;});
    back.disabled=index===0;
    next.hidden=index===4;
    panel.querySelector('progress').value=index+1;
    panel.querySelector('[data-guide-status]').textContent='Step '+(index+1)+' of 5: '+(steps[index].querySelector('h2')?.textContent||'Review and pay');
    updatePayButton();
    if(focus){panel.scrollIntoView({block:'start'});const heading=steps[index].querySelector('h2');if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true});}}
  };
  function updatePayButton(){
    if(!submit||form.dataset.submitting==='true')return;
    const multi=form.elements.rideType?.value==='multi';
    submit.textContent=multi?'Send request for approval':form.elements.paymentMethod?.value==='Stripe'?'Book & pay online':'Book & pay in person';
  }
  function validStep(index){
    for(const field of steps[index].querySelectorAll('input,select,textarea')){
      if(field.name !== 'promoCode' && field.willValidate && !field.checkValidity()){field.reportValidity();return false;}
    }
    return true;
  }
  back.addEventListener('click',()=>show(Math.max(0,current-1)));
  next.addEventListener('click',async()=>{
    if(!validStep(current))return;
    const index=current;
    // Calculate the package route after addresses; ride routes after trip times (including return time).
    const routeStep=form.dataset.service==='package'?0:2;
    if(index===routeStep){
      next.disabled=true;next.textContent='Checking your route…';
      try{if(!(await calculateRoute(form))){const status=form.querySelector('[data-route-status]');const message=status?.textContent||'Check your pickup and destination addresses.';if(form.dataset.service==='ride')show(1);alert(message);return;}}
      finally{next.disabled=false;next.textContent='Next';}
    }
    if(current===index)show(Math.min(4,index+1));
  });
  form.elements.paymentMethod?.addEventListener('change',updatePayButton);
  form.elements.rideType?.addEventListener('change',updatePayButton);
  form.addEventListener('invalid',e=>{
    const index=steps.findIndex(step=>step.contains(e.target));
    if(index>=0&&index!==current)show(index);
  },true);
  form.addEventListener('submit',e=>{if(current!==4){e.preventDefault();e.stopImmediatePropagation();next.click();}},true);
  show(0,false);
}
document.querySelectorAll('[data-booking-form]').forEach(setupGuidedBooking);

document.querySelectorAll('[data-booking-form]').forEach((form) => {
  const calculator = form.dataset.service === 'package' ? calculatePackage : calculateRide;
  form.addEventListener('input', () => calculator(form));
  calculator(form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (form.dataset.submitting === 'true') return;
    form.dataset.submitting = 'true';
    const submitButton = form.querySelector('button[type="submit"]');
    const originalButtonText = submitButton?.textContent;
    if (submitButton) {
      submitButton.disabled = true;
      submitButton.textContent = 'Saving request…';
    }
    const unlockBooking = () => {
      delete form.dataset.submitting;
      if (submitButton) {
        submitButton.disabled = false;
        submitButton.textContent = originalButtonText;
      }
    };
    if (form.dataset.service === 'ride' && !(await calculateRoute(form))) {
      const routeStatus = form.querySelector('[data-route-status]');
      if (routeStatus) {
        routeStatus.closest('section')?.scrollIntoView({block:'start'});
        routeStatus.focus({preventScroll:true});
      }
      unlockBooking(); return;
    }
    if (form.dataset.service === 'ride' && form.elements.rideType?.value === 'round') {
      const depart = new Date(`${form.elements.date.value}T${form.elements.time.value}`);
      const back = new Date(`${form.elements.returnDate.value}T${form.elements.returnTime.value}`);
      if (!form.elements.returnDate.value || !form.elements.returnTime.value || Number.isNaN(back.getTime()) || back.getTime() < depart.getTime() + Number(form.elements.minutes.value) * 60000) {
        alert('Please choose a return pickup date and time after the outbound ride arrives.');
        unlockBooking(); return;
      }
    }
    const fields = Object.fromEntries(new FormData(form));
    const quote = calculator(form);
    const addressFields = form.querySelectorAll('[data-address]');
    const pickupField = form.elements.pickup || addressFields[0];
    const deliveryField = form.elements.delivery || addressFields[1];
    const order = {
      id: makeId(),
      service: form.dataset.service,
      status: 'Requested',
      createdAt: new Date().toLocaleString(),
      accountId: currentUser()?.id || null,
      ...fields,
      ...quote,
      pickupLat: pickupField?.dataset.lat || '',
      pickupLon: pickupField?.dataset.lon || '',
      deliveryLat: deliveryField?.dataset.lat || '',
      deliveryLon: deliveryField?.dataset.lon || '',
      returnPickup: form.dataset.service === 'ride' && form.elements.rideType?.value === 'round' ? form.elements.delivery.value : '',
      returnDestination: form.dataset.service === 'ride' && form.elements.rideType?.value === 'round' ? form.elements.pickup.value : '',
      stops: form.dataset.service === 'ride' ? [...form.querySelectorAll('[data-stop-address]')].map(input => ({ address: input.value, lat: input.dataset.lat, lon: input.dataset.lon })) : [],
      paymentStatus: quote.quotePending ? 'Quote pending' : (fields.paymentMethod === 'Stripe' ? 'Awaiting payment' : 'Pay in Person')
    };
    const availability = await checkRideAvailability(order);
    order.availabilityCheck = availability;
    if (availability.requiresApproval) {
      order.status = 'Pending Approval';
      order.paymentStatus = 'Approval pending';
    }
    const orders = readOrders(); orders.unshift(order); saveOrders(orders);
    try {
      const client = await hhtSupabaseReady;
      const { data: { user } } = await client.auth.getUser();
      const { error: orderError } = user
        ? await client.from('orders').insert({ id: order.id, user_id: user.id, service: order.service, status: order.status, total: order.total, payload: order })
        : await client.rpc('create_guest_order', { p_id: order.id, p_service: order.service, p_status: order.status, p_total: order.total, p_payload: order });
      if (orderError) throw orderError;
    } catch (error) {
      console.warn('Cloud booking save unavailable.', error);
      window.alert(`We could not save your request. ${error.message || 'Please check your connection and try again.'}`);
      unlockBooking();
      return;
    }
    try {
      await sendOrderNotification(order);
    } catch (error) { console.warn('Email notification unavailable.', error); }
    if (order.quotePending || order.status === 'Pending Approval') {
      window.location.href = `receipt.html?id=${encodeURIComponent(order.id)}`;
      return;
    }
    if (order.paymentMethod === 'Stripe') {
      try {
        await startStripeCheckout(order);
        return;
      } catch (error) {
        console.warn('Stripe Checkout unavailable.', error);
        window.alert(`Your request was saved, but payment could not be started. ${error.message}`);
        window.location.href = `receipt.html?id=${encodeURIComponent(order.id)}`;
        return;
      }
    }
    window.location.href = `receipt.html?id=${encodeURIComponent(order.id)}`;
  });
});

function orderDetails(order) { return `<div class="detail-list">${order.rideType === 'round' ? `<div><span>Trip type</span><strong>Round trip</strong></div><div><span>Return pickup</span><strong>${escapePortalText(order.returnPickup || order.delivery)}</strong></div><div><span>Return drop-off</span><strong>${escapePortalText(order.returnDestination || order.pickup)}</strong></div><div><span>Return date &amp; time</span><strong>${escapePortalText((order.returnDate || '') + ' ' + (order.returnTime || ''))}</strong></div>` : ''}<div><span>Service</span><strong>${order.service}</strong></div><div><span>Status</span><strong><i class="status-pill">${order.status}</i></strong></div><div><span>Pickup</span><strong>${order.pickup}</strong></div><div><span>Delivery</span><strong>${order.delivery}</strong></div>${Array.isArray(order.stops) ? order.stops.map((stop, index) => `<div><span>Stop ${index + 1}</span><strong>${escapePortalText(stop.address || '')}</strong></div>`).join('') : ''}<div><span>Customer</span><strong>${order.customerName}</strong></div><div><span>Phone</span><strong>${order.phone}</strong></div><div><span>Promo</span><strong>${order.promoCode ? (order.promoPending ? `${order.promoCode} (apply to final quote)` : `${order.promoCode} (-${money(order.promoDiscount)})`) : 'None'}</strong></div></div>`; }

const trackingForm = document.querySelector('[data-tracking-form]');
if (trackingForm) trackingForm.addEventListener('submit', (event) => { event.preventDefault(); const q = new FormData(trackingForm).get('lookup').trim().toLowerCase(); const matches = readOrders().filter(o => o.id.toLowerCase() === q || o.phone.replace(/\D/g, '') === q.replace(/\D/g, '')); const result = document.querySelector('[data-tracking-result]'); result.innerHTML = matches.length ? matches.map(o => `<article class="result-card"><h2>${o.id}</h2>${orderDetails(o)}<a class="button button-small button-secondary" href="receipt.html?id=${encodeURIComponent(o.id)}">View receipt</a></article>`).join('') : '<p>No order was found. Check the receipt number or phone number and try again.</p>'; });

const receipt = document.querySelector('[data-receipt]');
if (receipt) { const id = new URLSearchParams(location.search).get('id'); const order = readOrders().find(o => o.id === id); receipt.innerHTML = order ? `<p class="eyebrow">AllMovingParts LLC</p><h1>Digital receipt</h1><p class="receipt-id">${order.id}</p><p>Created ${order.createdAt}</p><hr>${orderDetails(order)}<hr>${order.service === 'package' ? `<div class="receipt-row"><span>${order.size} package</span><strong>${money(order.base)}</strong></div><div class="receipt-row"><span>Distance surcharge</span><strong>${money(order.surcharge)}</strong></div><div class="receipt-row"><span>Distance</span><strong>${order.miles} miles</strong></div><div class="receipt-row receipt-total"><span>Total</span><strong>${money(order.total)}</strong></div>` : order.quotePending ? `<div class="receipt-row"><span>Booking type</span><strong>Multi-day ride request</strong></div><div class="receipt-row"><span>Service dates</span><strong>${order.startDate || 'To be confirmed'} to ${order.endDate || 'To be confirmed'}</strong></div><div class="receipt-row"><span>Rides per day</span><strong>${order.ridesPerDay || 1}</strong></div><div class="receipt-row"><span>Estimated rides</span><strong>${order.estimatedRideCount || 'To be confirmed'}</strong></div><div class="receipt-row"><span>Per-ride estimate</span><strong>${order.perRideEstimate ? money(order.perRideEstimate) : 'To be confirmed'}</strong></div>${order.promoCode ? `<div class="receipt-row"><span>Promo discount</span><strong>-${money(order.promoDiscount)}</strong></div>` : ''}<div class="receipt-row receipt-total"><span>Pre-approval estimate</span><strong>${order.total ? money(order.total) : 'To be confirmed'}</strong></div><p>This estimate is not a final charge. Availability, route changes, added stops, tolls, and schedule changes may affect the approved price.</p>` : order.rideType === 'round' ? `<h2>Round-trip breakdown</h2><div class="receipt-row"><span>Outbound · ${escapePortalText(order.date || '')} ${escapePortalText(order.time || '')}</span><strong>${money(order.outboundFare)}</strong></div><div class="receipt-row"><span>Outbound distance / time</span><strong>${escapePortalText(order.outboundMiles || 0)} mi · ${escapePortalText(order.outboundMinutes || 0)} min</strong></div><div class="receipt-row"><span>Return · ${escapePortalText(order.returnDate || '')} ${escapePortalText(order.returnTime || '')}</span><strong>${money(order.returnFare)}</strong></div><div class="receipt-row"><span>Return distance / time</span><strong>${escapePortalText(order.returnMiles || 0)} mi · ${escapePortalText(order.returnMinutes || 0)} min</strong></div>${order.promoDiscount ? `<div class="receipt-row"><span>Discount</span><strong>-${money(order.promoDiscount)}</strong></div>` : ''}<div class="receipt-row receipt-total"><span>Round-trip total</span><strong>${money(order.total)}</strong></div>` : `<div class="receipt-row"><span>Base fare</span><strong>${money(order.base)}</strong></div><div class="receipt-row"><span>Mileage (${order.miles} miles)</span><strong>${money(order.mileCharge)}</strong></div><div class="receipt-row"><span>Time (${order.minutes} minutes)</span><strong>${money(order.minuteCharge)}</strong></div>${order.promoDiscount ? `<div class="receipt-row"><span>${order.promoCode === 'MULTISTOP20' ? 'Multi-stop discount (20%)' : 'Discount'}</span><strong>-${money(order.promoDiscount)}</strong></div>` : ''}<div class="receipt-row receipt-total"><span>Total</span><strong>${money(order.total)}</strong></div>`}<hr><p><strong>Hustle Hard. Deliver Smart.</strong><br>239-800-1380<br>Powered by ALLMOVINGPARTS LLC</p>` : '<h1>Receipt not found</h1><p>This receipt is not available in this browser.</p>'; }

function requestStatusNote(status) {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'status-note-dialog';
    dialog.innerHTML = `<form method="dialog"><div class="status-note-header"><p class="eyebrow">Status update</p><h2>${escapePortalText(status)} request</h2></div><div class="status-note-body"><label for="status-note-text">Why is this request being ${escapePortalText(status.toLowerCase())}?</label><textarea id="status-note-text" rows="4" required placeholder="Enter a note for the customer and your records"></textarea><p class="status-note-error" aria-live="polite"></p></div><div class="status-note-actions"><button type="button" class="button button-secondary" data-status-note-cancel>Cancel</button><button type="submit" class="button button-primary">Save note</button></div></form>`;
    document.body.append(dialog);
    const textarea = dialog.querySelector('#status-note-text');
    const closeWith = (value) => { dialog.close(); resolve(value); };
    dialog.querySelector('[data-status-note-cancel]').addEventListener('click', () => closeWith(null));
    dialog.querySelector('form').addEventListener('submit', (event) => {
      event.preventDefault();
      const note = textarea.value.trim();
      if (!note) { dialog.querySelector('.status-note-error').textContent = 'Please enter a note before saving.'; return; }
      closeWith(note);
    });
    dialog.addEventListener('close', () => { dialog.remove(); });
    dialog.showModal();
    textarea.focus();
  });
}

function getAdminFilteredOrders(orders) {
  const filter = document.querySelector('[data-admin-filter]')?.value || 'all';
  const today = new Date().toDateString();
  if (filter === 'active') return orders.filter((order) => !['Delivered', 'Completed', 'Rejected', 'Cancelled'].includes(order.status));
  if (filter === 'pending') return orders.filter((order) => ['Requested', 'Pending Approval'].includes(order.status));
  if (filter === 'today') return orders.filter((order) => new Date(order.createdAt).toDateString() === today);
  if (filter === 'multi') return orders.filter((order) => order.rideType === 'multi' || order.preApprovalEstimate);
  if (filter === 'paid') return orders.filter((order) => order.paymentStatus === 'Paid');
  if (filter === 'cancelled') return orders.filter((order) => ['Cancelled', 'Rejected'].includes(order.status));
  return orders;
}

function renderAdmin() {
  const orders = readOrders();
  const body = document.querySelector('[data-admin-orders]');
  if (!body) return;
  const delivered = orders.filter((order) => ['Delivered', 'Completed'].includes(order.status));
  const visibleOrders = getAdminFilteredOrders(orders);
  document.querySelector('[data-admin-stats]').innerHTML = `<article class="stat-card"><span>Total requests</span><strong>${orders.length}</strong></article><article class="stat-card"><span>Active requests</span><strong>${orders.filter((order) => !['Delivered', 'Completed', 'Rejected', 'Cancelled'].includes(order.status)).length}</strong></article><article class="stat-card"><span>Delivered revenue</span><strong>${money(delivered.reduce((sum, order) => sum + Number(order.total || 0), 0))}</strong></article>`;
  body.innerHTML = visibleOrders.length ? visibleOrders.map((order) => `<tr><td><a class="admin-order-link" data-order-details="${escapePortalText(order.id)}" href="receipt.html?id=${encodeURIComponent(order.id)}" aria-label="View details for order ${escapePortalText(order.id)}">${escapePortalText(order.id)}</a></td><td>${escapePortalText(order.customerName)}<br><small>${escapePortalText(order.phone)}</small></td><td>${escapePortalText(order.service==='babysitting'?'HH Community Care':order.service)}${order.service==='babysitting'&&Array.isArray(order.sessions)?`<small class="order-request-time">${order.sessions.length} session${order.sessions.length===1?'':'s'}</small>`:''}</td><td>${order.preApprovalEstimate ? `Est. ${money(order.total)}` : (order.total ? money(order.total) : 'TBD')}</td><td><select data-status="${escapePortalText(order.id)}">${statuses.map((status) => `<option ${status === order.status ? 'selected' : ''}>${status}</option>`).join('')}</select></td><td><button type="button" class="button button-small button-primary" data-combine-row="${escapePortalText(order.id)}">Combine Invoices</button><a class="button button-secondary" href="receipt.html?id=${encodeURIComponent(order.id)}">Create Invoice</a><small class="order-request-time">Received: ${escapePortalText(order.createdAt || 'Not available')}</small><small class="order-completed-time">Completed: ${escapePortalText(order.completedAt || 'Not completed')}</small></td></tr>`).join('') : '<tr><td colspan="6">No requests match this filter.</td></tr>';
  // Order-detail links are handled once through the shared document listener below.
  body.querySelectorAll('[data-combine-row]').forEach((button) => button.addEventListener('click', () => hhtCombineInvoices(button.dataset.combineRow))); body.querySelectorAll('[data-status]').forEach((element) => element.addEventListener('change', async () => {
    const nextStatus = element.value;
    const list = readOrders();
    const item = list.find((order) => order.id === element.dataset.status);
    const needsNote = ['Rejected', 'Cancelled'].includes(nextStatus);
    const note = needsNote ? await requestStatusNote(nextStatus) : '';
    if (needsNote && !note) { element.value = item?.status || 'Requested'; return; }
    if (item) {
      item.status = nextStatus;
      if (needsNote) {
        item.cancellationNote = note;
        item.cancelledBy = 'Admin';
        item.cancelledAt = new Date().toLocaleString();
      }
      if (['Delivered', 'Completed'].includes(nextStatus) && !item.completedAt) item.completedAt = new Date().toLocaleString();
      saveOrders(list);
    }
    try {
      const client = await hhtSupabaseReady;
      const { error } = await client.from('orders').update({ status: nextStatus, payload: item }).eq('id', element.dataset.status);
      if (error) throw error;
    } catch (error) {
      console.warn('Cloud status update unavailable.', error);
    }
    if (item) sendOrderNotification(item, 'status_update').catch((error) => console.warn('Status notification unavailable.', error));
    renderAdmin();
  }));
  document.dispatchEvent(new Event('hht:admin-rendered'));
}
document.querySelector('[data-admin-filter]')?.addEventListener('change', renderAdmin);

function hhtCalendarEvents(order) {
  const dayMs = 86400000;
  function validDate(value) {
    const s = String(value || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
    const ms = Date.parse(s + 'T00:00:00Z');
    return Number.isFinite(ms) && new Date(ms).toISOString().slice(0,10) === s ? s : '';
  }
  const validTime = value => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(value || '')) ? String(value) : '';
  const clock = new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const wall = ms => {
    const p = Object.fromEntries(clock.formatToParts(ms).map(part=>[part.type,part.value]));
    return Date.parse(p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute+':00Z');
  };
  function easternInstant(date,time) {
    if (!validDate(date) || !validTime(time)) return NaN;
    const target = Date.parse(date+'T'+time+':00Z');
    // Select the first occurrence if a clock time repeats at the fall transition.
    const guesses = [target-dayMs,target+dayMs].map(ms=>target+(ms-wall(ms)));
    return Math.min(...guesses.filter(ms=>wall(ms)===target));
  }
  const events = [], issues = [];
  const multi = order.service === 'ride' && order.rideType === 'multi';
  const round = order.service === 'ride' && order.rideType === 'round';
  const service = order.service === 'package' ? 'Package delivery' : 'Ride';
  const entries = order.selectedDates || order.serviceDates || order.dates || [];
  const rawDates = Array.isArray(entries) ? entries : String(entries).split(',').map(s=>s.trim()).filter(Boolean);
  const overrides = new Map();
  const days = new Set();
  if (multi && rawDates.length) {
    for (const entry of rawDates) {
      const date = validDate(typeof entry === 'object' && entry ? entry.date : entry);
      if (!date) { issues.push('One saved service date is invalid.'); continue; }
      days.add(date);
      if (entry && typeof entry === 'object') overrides.set(date,entry);
    }
  } else if (multi) {
    const start = validDate(order.startDate), end = validDate(order.endDate || order.startDate);
    const span = (Date.parse(end)-Date.parse(start))/dayMs;
    if (start && end && span >= 0 && span < 366) {
      for (let offset=0;offset<=span;offset++) days.add(new Date(Date.parse(start)+offset*dayMs).toISOString().slice(0,10));
    } else {
      issues.push('The saved date range is missing, invalid, or longer than a year.');
    }
  }
  const byDate = Array.isArray(order.dailySchedule) ? order.dailySchedule : [];
  byDate.forEach(row=>{ if (row && validDate(row.date)) overrides.set(row.date,row); });
  const stopAddresses = Array.isArray(order.stops) ? order.stops.map(s=>s?.address).filter(Boolean) : [];
  function push(date,time,leg,from,to,minutes) {
    const start = easternInstant(date,time);
    if (!Number.isFinite(start)) { issues.push((date || 'Undated') + ': ' + (leg==='return'?'return ':'') + 'pickup time missing or invalid.'); return; }
    const duration = Number(minutes);
    const title = service+(leg==='return'?' (return)':'')+' - '+(order.customerName || 'Customer');
    const details = ['Order: '+order.id,'Pickup: '+(from||'Not provided'),'Drop-off: '+(to||'Not provided'),
      leg!=='return' && stopAddresses.length ? 'Stops: '+stopAddresses.join(' → ') : '',
      order.status ? 'Status: '+order.status : '',
      order.multiRideDetails ? 'Schedule notes: '+order.multiRideDetails : '',
      !Number.isFinite(duration)||duration<=0 ? 'Calendar end is a one-hour placeholder; ride duration was not saved.' : ''].filter(Boolean).join('\n');
    events.push({date,time,leg,start,end:start+(Number.isFinite(duration)&&duration>0?duration:60)*60000,title,details,location:from||''});
  }
  if (multi) {
    for (const date of [...days].sort()) {
      const row = overrides.get(date) || {};
      push(date,row.pickupTime || row.start || row.time || order.dailyStartTime || order.time,'outbound',order.pickup,order.delivery,order.outboundMinutes || order.minutes);
      if (Number(order.ridesPerDay) === 2) push(date,row.returnTime || row.end || order.dailyEndTime,'return',order.delivery,order.pickup,order.returnMinutes || order.minutes);
    }
  } else {
    push(order.date,order.time,'outbound',order.pickup,order.delivery,order.outboundMinutes || order.minutes);
    if (round) push(order.returnDate,order.returnTime,'return',order.returnPickup || order.delivery,order.returnDestination || order.pickup,order.returnMinutes);
  }
  events.sort((a,b)=>a.start-b.start);
  return {events,issues,multi,round};
}

function hhtCalendarStamp(ms) {
  return new Date(ms).toISOString().replace(/[-:]/g,'').replace(/\.\d{3}Z$/,'Z');
}
function hhtGoogleCalendarUrl(event) {
  const params = new URLSearchParams({action:'TEMPLATE',text:event.title,details:event.details,location:event.location,
    dates:hhtCalendarStamp(event.start)+'/'+hhtCalendarStamp(event.end),ctz:'America/New_York'});
  return 'https://calendar.google.com/calendar/render?'+params.toString();
}
function hhtCalendarFile(orderId,events,now=Date.now()) {
  const esc = value=>String(value ?? '').replace(/\\/g,'\\\\').replace(/\r\n|\r|\n/g,'\\n').replace(/,/g,'\\,').replace(/;/g,'\\;');
  const encoder=new TextEncoder();
  const fold = line=>{
    let output='', width=0;
    for(const character of line) {
      const size=encoder.encode(character).length;
      if(width+size>75){output+='\r\n ';width=1;}
      output+=character;width+=size;
    }
    return output;
  };
  const stamp=hhtCalendarStamp(now);
  return ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Hustle Hall Transport//Booking Calendar//EN','CALSCALE:GREGORIAN',
    ...events.flatMap(e=>['BEGIN:VEVENT','UID:'+encodeURIComponent(String(orderId))+'-'+e.date+'-'+e.leg+'@hustlehall.allmovingparts.com',
      'DTSTAMP:'+stamp,'DTSTART:'+hhtCalendarStamp(e.start),'DTEND:'+hhtCalendarStamp(e.end),'SUMMARY:'+esc(e.title),
      'DESCRIPTION:'+esc(e.details),'LOCATION:'+esc(e.location),'END:VEVENT']),'END:VCALENDAR'].map(fold).join('\r\n')+'\r\n';
}
function hhtCalendarControls(order,schedule) {
  const {events,issues,multi,round}=schedule;
  const warning=issues.length?' <p role="status">'+escapePortalText(issues.join(' ')+' No event will be added for a missing time.')+'</p>':'';
  const cancelled=['Cancelled','Rejected'].includes(order.status);
  if (cancelled) return '';
  const link=(event,label)=>'<a class="button button-primary" target="_blank" rel="noopener noreferrer" href="'+escapePortalText(hhtGoogleCalendarUrl(event))+'">'+escapePortalText(label)+'</a>';
  if (!multi&&!round) return (events.length?link(events[0],'Add to Google Calendar'):'')+warning;
  const pretty = new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
  return '<section class="order-calendar-schedule">'+warning+
    (events.length?'<details><summary class="button button-primary">Add to Google Calendar ('+events.length+' '+(events.length===1?'event':'events')+')</summary>'+
      '<h3>Scheduled rides (Eastern time)</h3><ul>'+events.map(e=>'<li>'+link(e,(e.leg==='return'?'Return pickup':'Outbound pickup')+' · '+pretty.format(e.start))+'</li>').join('')+'</ul>'+
      (order.multiRideDetails?'<p>Check the schedule notes before adding these events. The calendar uses the saved pickup times.</p>':'')+
      '<button type="button" class="button button-primary" data-download-order-calendar>Download all '+events.length+' calendar events</button><p>On a computer, import the file in <a href="https://support.google.com/calendar/answer/37118?hl=en" target="_blank" rel="noopener noreferrer">Google Calendar</a>. On a phone, open each event above and tap Save.</p></details>':'')+'</section>';
}

function openAdminOrderDetails(order) {
  const mapsLink = (address) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address || '')}`;
  const isSitting = order.service === 'babysitting';
  const calendarSchedule = isSitting ? null : hhtCalendarEvents(order);
  const dates = isSitting && Array.isArray(order.sessions) && order.sessions.length ? order.sessions : [{date:order.date,start:order.time,end:order.endTime}];
  const fields = isSitting ? [
    ['Order number', order.id], ['Service', 'Babysitting'], ['Status', order.status], ['Payer', order.customerName],
    ['Payment status', order.paymentStatus || 'Not paid'],
    ...dates.map((session,index)=>['Session '+(index+1), `${session.date || 'Date not set'} · ${session.start || 'Start not set'}–${session.end || 'End not set'} ET`]),
    ...(order.bookingDiscount > 0 ? [['Subtotal', money(order.bookingSubtotal)], ['Multi-date discount (20%)', '−'+money(order.bookingDiscount)]] : []),
    ['Total', money(order.total)]
  ] : [
    ['Order number', order.id],
    ['Service', order.service === 'package' ? 'Package delivery' : 'Ride request'],
    ['Status', order.status],
    ['Customer', order.customerName],
    ['Customer phone', order.phone],
    ['Customer email', order.email || 'Not provided'],
    ['Payment method', order.paymentMethod || 'Not selected'],
    ['Payment status', order.paymentStatus || 'Not paid'],
    ['Pickup address', order.pickup],
    ['Delivery address', order.delivery],
    ['Pickup date', order.date || 'Not specified'],
    ['Pickup time', order.time || 'Not specified'],
    ...(order.rideType === 'round' ? [['Trip type', 'Round trip'], ['Return pickup', order.returnPickup || order.delivery], ['Return destination', order.returnDestination || order.pickup], ['Return date', order.returnDate], ['Return pickup time', order.returnTime]] : []),
    ['Preferred drop-off time', order.dropoffTime || 'Not specified'],
    ['Distance', order.miles ? `${order.miles} miles` : 'Not calculated'],
    [order.preApprovalEstimate ? 'Pre-approval estimate' : 'Estimated total', money(order.total)]
  ];
  if (order.cancellationNote) fields.splice(3, 0, ['Cancellation/rejection note', order.cancellationNote], ['Updated by', order.cancelledBy || 'Not specified'], ['Update time', order.cancelledAt || 'Not available']);
  if (order.service === 'package') fields.splice(8, 0, ['Recipient', order.recipient || 'Not provided'], ['Recipient phone', order.recipientPhone || 'Not provided'], ['Package size', order.size || order.packageSize || 'Not specified'], ['Package description', order.description || 'Not provided']);
  if (order.service === 'ride') fields.splice(8, 0, ['Passengers', order.passengers || 'Not specified'], ['Travel time', order.minutes ? `${order.minutes} minutes` : 'Not calculated']);
  if (order.instructions) fields.push(['Special instructions', order.instructions]);
  if (order.deliveryProof?.deliveredAt) fields.push(['Delivered at', order.deliveryProof.deliveredAt], ['Received by', order.deliveryProof.signedBy || 'Not recorded']);
  if (order.deliveryProof?.notes) fields.push(['Delivery notes', order.deliveryProof.notes]);
  const dialog = document.createElement('dialog');
  dialog.className = 'order-details-dialog';
  dialog.innerHTML = `<div class="order-details-header"><div><p class="eyebrow">Request details</p><h2>${escapePortalText(order.id)}</h2></div><button type="button" class="order-details-close" aria-label="Close details">&times;</button></div><div class="admin-detail-grid">${fields.map(([label, value]) => {
    const isAddress = ['Pickup address', 'Delivery address', 'Return pickup', 'Return destination'].includes(label);
    const mapText = label === 'Pickup address' || label === 'Return pickup' ? 'Open pickup in Google Maps ↗' : 'Open drop-off in Google Maps ↗';
    const content = isAddress && value ? `<a class="address-map-link" href="${mapsLink(value)}" target="_blank" rel="noopener noreferrer" aria-label="${mapText}">${escapePortalText(value)}<small>${mapText}</small></a>` : escapePortalText(value);
    return `<div><span>${escapePortalText(label)}</span><strong>${content}</strong></div>`;
  }).join('')}</div>${order.deliveryProof ? `<section class="delivery-proof"><h3>Proof of delivery</h3><p><strong>Signed by:</strong> ${escapePortalText(order.deliveryProof.signedBy || 'Not recorded')}</p>${order.deliveryProof.photo ? `<img src="${order.deliveryProof.photo}" alt="Delivery proof photo for ${escapePortalText(order.id)}">` : ''}${order.deliveryProof.signature ? `<img class="delivery-signature" src="${order.deliveryProof.signature}" alt="Customer signature">` : ''}</section>` : ''}<div class="order-details-actions">${isSitting?'<p>Use Create invoice on this order’s dashboard row, or select it with another order for a combined invoice.</p>':`${hhtCalendarControls(order,calendarSchedule)}<button type="button" class="button button-primary" data-edit-invoice>Edit invoice</button><button type="button" class="button button-secondary" data-combine-invoices>${order.combinedInvoice ? 'Update Combined Invoice' : 'Combine Invoices'}</button><a class="button button-secondary" href="receipt.html?id=${encodeURIComponent(order.id)}">Create Invoice</a>`}<button type="button" class="button button-secondary" data-close-order-details>Close</button></div>`;
  dialog.querySelector('[data-download-order-calendar]')?.addEventListener('click', () => {
    const url = URL.createObjectURL(new Blob([hhtCalendarFile(order.id,calendarSchedule.events)],{type:'text/calendar;charset=utf-8'}));
    const file = document.createElement('a');
    file.href = url;
    file.download = 'Hustle-Hall-'+String(order.id).replace(/[^a-z0-9-]/gi,'-')+'.ics';
    document.body.append(file);file.click();file.remove();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  });
  document.body.append(dialog);
  const close = () => dialog.close();
  dialog.querySelector('.order-details-close').addEventListener('click', close);
  dialog.querySelector('[data-close-order-details]').addEventListener('click', close);
  dialog.querySelector('[data-edit-invoice]')?.addEventListener('click', () => {
    close();
    hhtEditInvoice(order.id);
  });
  dialog.querySelector('[data-combine-invoices]')?.addEventListener('click', () => {
    close();
    hhtCombineInvoices(order.id);
  });
  dialog.addEventListener('close', () => dialog.remove());
  dialog.showModal();
}

document.addEventListener('click', (event) => {
  const orderLink = event.target.closest?.('[data-order-details], [data-admin-orders] td:first-child a');
  if (!orderLink) return;
  event.preventDefault();
  const orderId = orderLink.dataset.orderDetails || new URL(orderLink.href, location.href).searchParams.get('id');
  const order = readOrders().find((savedOrder) => savedOrder.id === orderId);
  if (order) openAdminOrderDetails(order);
});
if (document.querySelector('[data-admin-orders]')) {
  const pushScript = document.createElement('script');
  pushScript.src = 'push.js';
  pushScript.defer = true;
  document.head.append(pushScript);
}
document.querySelector('[data-export]')?.addEventListener('click', () => { const orders = readOrders(); const keys = ['id','createdAt','service','customerName','phone','pickup','delivery','status','total']; const csv=[keys.join(','),...orders.map(o=>keys.map(k=>`"${String(o[k]??'').replaceAll('"','""')}"`).join(','))].join('\n'); const link=document.createElement('a'); link.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'})); link.download='hustle-hall-orders.csv'; link.click(); URL.revokeObjectURL(link.href); });

const driverOrders = document.querySelector('[data-driver-orders]');
async function saveDriverOrder(order) {
  const orders = readOrders(); const index = orders.findIndex((item) => item.id === order.id);
  if (index >= 0) orders[index] = order; saveOrders(orders);
  try { const client = await hhtSupabaseReady; const { error } = await client.from('orders').update({ status: order.status, payload: order }).eq('id', order.id); if (error) throw error; } catch (error) { console.warn('Cloud driver update unavailable.', error); }
  sendOrderNotification(order, 'status_update').catch((error) => console.warn('Customer update unavailable.', error));
}
function drawSignature(canvas) {
  const context = canvas.getContext('2d'); context.lineWidth = 2.2; context.lineCap = 'round'; context.strokeStyle = '#150810'; let drawing = false; let signed = false;
  const point = (event) => { const rect = canvas.getBoundingClientRect(); return { x: (event.clientX - rect.left) * (canvas.width / rect.width), y: (event.clientY - rect.top) * (canvas.height / rect.height) }; };
  canvas.addEventListener('pointerdown', (event) => { drawing = true; signed = true; canvas.setPointerCapture(event.pointerId); const p = point(event); context.beginPath(); context.moveTo(p.x, p.y); });
  canvas.addEventListener('pointermove', (event) => { if (!drawing) return; const p = point(event); context.lineTo(p.x, p.y); context.stroke(); }); canvas.addEventListener('pointerup', () => { drawing = false; });
  return { clear: () => { context.clearRect(0, 0, canvas.width, canvas.height); signed = false; }, has: () => signed, data: () => canvas.toDataURL('image/png') };
}
function resizeProofPhoto(file) {
  return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onerror = () => reject(new Error('The delivery photo could not be read.')); reader.onload = () => { const image = new Image(); image.onload = () => { const scale = Math.min(1, 1000 / Math.max(image.width, image.height)); const canvas = document.createElement('canvas'); canvas.width = Math.round(image.width * scale); canvas.height = Math.round(image.height * scale); canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height); resolve(canvas.toDataURL('image/jpeg', .78)); }; image.onerror = () => reject(new Error('The delivery photo could not be prepared.')); image.src = reader.result; }; reader.readAsDataURL(file); });
}
function openDeliveryProof(order) {
  const dialog = document.createElement('dialog'); dialog.className = 'delivery-proof-dialog';
  dialog.innerHTML = `<form method="dialog"><div class="status-note-header"><p class="eyebrow">Complete delivery</p><h2>${escapePortalText(order.id)}</h2></div><div class="status-note-body"><label>Proof photo<input name="proofPhoto" type="file" accept="image/*" capture="environment" required></label><label>Received by<input name="signedBy" required placeholder="Recipient full name"></label><label>Customer signature<canvas class="signature-pad" width="640" height="180" aria-label="Signature area"></canvas><button class="clear-signature" type="button">Clear signature</button></label><label>Delivery notes (optional)<textarea name="deliveryNotes" rows="3" placeholder="Where the item was left or any delivery details"></textarea></label><p class="status-note-error" aria-live="polite"></p></div><div class="status-note-actions"><button type="button" class="button button-secondary" data-close-proof>Cancel</button><button type="submit" class="button button-primary">Save proof &amp; mark delivered</button></div></form>`;
  document.body.append(dialog); const signature = drawSignature(dialog.querySelector('.signature-pad')); const close = () => dialog.close(); dialog.querySelector('[data-close-proof]').addEventListener('click', close); dialog.querySelector('.clear-signature').addEventListener('click', signature.clear);
  dialog.querySelector('form').addEventListener('submit', async (event) => { event.preventDefault(); const form = event.currentTarget; const error = dialog.querySelector('.status-note-error'); const photo = form.elements.proofPhoto.files[0]; if (!photo || !signature.has()) { error.textContent = 'Add a delivery photo and the recipient signature before completing this order.'; return; } const submit = form.querySelector('[type="submit"]'); submit.disabled = true; submit.textContent = 'Saving proof.'; try { order.status = 'Delivered'; order.completedAt = new Date().toLocaleString(); order.deliveryProof = { photo: await resizeProofPhoto(photo), signedBy: form.elements.signedBy.value.trim(), signature: signature.data(), notes: form.elements.deliveryNotes.value.trim(), deliveredAt: order.completedAt }; await saveDriverOrder(order); close(); renderDriverOrders(); } catch (saveError) { error.textContent = saveError.message || 'We could not save the delivery proof.'; submit.disabled = false; submit.textContent = 'Save proof & mark delivered'; } });
  dialog.addEventListener('close', () => dialog.remove()); dialog.showModal();
}
function renderDriverOrders() {
  if (!driverOrders) return; const orders = readOrders().filter((order) => ['ride', 'package'].includes(order.service) && !['Cancelled', 'Rejected', 'Completed'].includes(order.status));
  driverOrders.innerHTML = orders.length ? orders.map((order) => { const text = encodeURIComponent(`Hustle Hall Transport update: Your ${order.service === 'package' ? 'delivery' : 'ride'} request ${order.id} is currently ${order.status}.`); return `<article class="driver-card"><div><h2>${escapePortalText(order.id)} <i class="status-pill">${escapePortalText(order.status)}</i></h2><p><strong>Pickup:</strong> ${escapePortalText(order.pickup)}</p><p><strong>Delivery:</strong> ${escapePortalText(order.delivery)}</p>${order.rideType === 'round' ? `<p><strong>Return pickup:</strong> ${escapePortalText(order.returnPickup || order.delivery)} · ${escapePortalText(order.returnDate || '')} ${escapePortalText(order.returnTime || '')}</p><p><strong>Return drop-off:</strong> ${escapePortalText(order.returnDestination || order.pickup)}</p>` : ''}${Array.isArray(order.stops) ? order.stops.map((stop, index) => `<p><strong>Stop ${index + 1}:</strong> ${escapePortalText(stop.address || '')}</p>`).join('') : ''}<p><strong>Customer:</strong> ${escapePortalText(order.customerName)} � ${escapePortalText(order.phone)}</p></div><div class="driver-actions"><a class="button button-secondary" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(order.pickup)}&destination=${encodeURIComponent(order.delivery)}${Array.isArray(order.stops) && order.stops.length ? `&waypoints=${encodeURIComponent(order.stops.map(stop => stop.address).join('|'))}` : ''}">Navigate outbound</a>${order.rideType === 'round' ? `<a class="button button-secondary" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(order.returnPickup || order.delivery)}&destination=${encodeURIComponent(order.returnDestination || order.pickup)}">Navigate return</a>` : ''}<a class="button button-secondary" href="sms:${String(order.phone || '').replace(/\D/g, '')}?body=${text}">Text customer</a><button class="button button-secondary" type="button" data-driver-status="${escapePortalText(order.id)}" data-next-status="Picked Up">Mark picked up</button><button class="button button-primary" type="button" data-complete-delivery="${escapePortalText(order.id)}">Complete delivery</button></div></article>`; }).join('') : '<p>No active requests are available in this browser yet.</p>';
  driverOrders.querySelectorAll('[data-driver-status]').forEach((button) => button.addEventListener('click', async () => { const order = readOrders().find((item) => item.id === button.dataset.driverStatus); if (!order) return; order.status = button.dataset.nextStatus; await saveDriverOrder(order); renderDriverOrders(); }));
  driverOrders.querySelectorAll('[data-complete-delivery]').forEach((button) => button.addEventListener('click', () => { const order = readOrders().find((item) => item.id === button.dataset.completeDelivery); if (order) openDeliveryProof(order); }));
}
renderDriverOrders();
// OpenStreetMap address suggestions and OSRM driving-route estimates for the local MVP.
let lastGeocodeRequest = 0;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function geocodeAddress(query) {
  const pause = Math.max(0, 1100 - (Date.now() - lastGeocodeRequest));
  if (pause) await delay(pause);
  lastGeocodeRequest = Date.now();
  const endpoint = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&countrycodes=us&q=${encodeURIComponent(query)}`;
  const response = await fetch(endpoint, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error('Address search is unavailable.');
  return response.json();
}

function drawRoute(form, origin, destination, coordinates) {
  const mapElement = form.querySelector('[data-route-map]');
  if (!mapElement || !window.L) return;
  if (!mapElement._map) {
    mapElement._map = L.map(mapElement, { scrollWheelZoom: false });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(mapElement._map);
  }
  const map = mapElement._map;
  if (mapElement._route) map.removeLayer(mapElement._route);
  if (mapElement._markers) mapElement._markers.forEach((marker) => map.removeLayer(marker));
  const points = coordinates.map(([longitude, latitude]) => [latitude, longitude]);
  mapElement._route = L.polyline(points, { color: '#e82d7c', weight: 5 }).addTo(map);
  mapElement._markers = [origin, ...form.querySelectorAll('[data-stop-address]'), destination].map(field => L.marker([field.dataset.lat, field.dataset.lon]).addTo(map));
  map.fitBounds(mapElement._route.getBounds(), { padding: [24, 24] });
}


async function calculateRoute(form) {
  const origin = form.elements.pickup, destination = form.elements.delivery;
  const inputs = [origin, ...form.querySelectorAll('[data-stop-address]'), destination];
  const status = form.querySelector('[data-route-status]');
  if (inputs.some(input => !input.value.trim())) {
    if (form.dataset.service === 'ride') {
      form.elements.miles.value = 0;
      if (form.elements.minutes) form.elements.minutes.value = 0;
      delete form.dataset.returnMiles; delete form.dataset.returnMinutes;
      calculateRide(form);
    }
    if (status) status.textContent = 'Enter all pickup, stop, and destination addresses.';
    return false;
  }
  try {
    if (status) status.textContent = 'Calculating the complete route…';
    const routeRequest = String(Number(form.dataset.routeRequest || 0) + 1);
    form.dataset.routeRequest = routeRequest;
    for (const input of inputs) {
      if (!input.dataset.lat || !input.dataset.lon) {
        const [place] = await geocodeAddress(input.value);
        if (!place) throw new Error('One of the route addresses could not be found.');
        input.value = place.display_name;
        input.dataset.lat = place.lat; input.dataset.lon = place.lon;
      }
    }
    const isRoundTrip = form.dataset.service === 'ride' && form.elements.rideType?.value === 'round';
    if (isRoundTrip) {
      const depart = new Date(`${form.elements.date?.value}T${form.elements.time?.value}`);
      const back = new Date(`${form.elements.returnDate?.value}T${form.elements.returnTime?.value}`);
      if (!form.elements.returnDate?.value || !form.elements.returnTime?.value || Number.isNaN(back.getTime()) || back.getTime() < depart.getTime() + Number(form.elements.minutes?.value || 0) * 60000) throw new Error('Choose a return pickup date and time after the outbound ride arrives.');
    }
    const coords = inputs.map(input => `${input.dataset.lon},${input.dataset.lat}`).join(';');
    const routeStillCurrent = () => form.dataset.routeRequest === routeRequest && [form.elements.pickup, ...form.querySelectorAll('[data-stop-address]'), form.elements.delivery].map(input => `${input.dataset.lon},${input.dataset.lat}`).join(';') === coords;
    const response = await fetch(`https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson`);
    const data = await response.json();
    if (!response.ok || data.code !== 'Ok' || !data.routes?.[0]) throw new Error('A driving route was not found.');
    const route = data.routes[0];
    if (isRoundTrip) {
      // Return travel is quoted separately because one-way streets can change its distance and duration.
      const returnCoords = [destination, origin].map(input => `${input.dataset.lon},${input.dataset.lat}`).join(';');
      const returnResponse = await fetch(`https://router.project-osrm.org/route/v1/driving/${returnCoords}?overview=false`);
      const returnData = await returnResponse.json();
      if (!returnResponse.ok || returnData.code !== 'Ok' || !returnData.routes?.[0]) throw new Error('The return driving route could not be calculated.');
      if (!routeStillCurrent()) return false;
      form.dataset.returnMiles = (returnData.routes[0].distance / 1609.344).toFixed(1);
      form.dataset.returnMinutes = String(Math.max(1, Math.ceil(returnData.routes[0].duration / 60)));
    } else {
      delete form.dataset.returnMiles; delete form.dataset.returnMinutes;
    }
    if (!routeStillCurrent()) return false;
    form.elements.miles.value = (route.distance / 1609.344).toFixed(1);
    if (form.elements.minutes) form.elements.minutes.value = Math.max(1, Math.ceil(route.duration / 60));
    (form.dataset.service === 'package' ? calculatePackage : calculateRide)(form);
    if (status) status.textContent = isRoundTrip ? `Outbound ${form.elements.miles.value} mi · Return ${form.dataset.returnMiles} mi · ${inputs.length - 2} outbound stop(s)` : `${form.elements.miles.value} miles · ${form.elements.minutes?.value || 0} minutes · ${inputs.length - 2} stop(s)`;
    drawRoute(form, origin, destination, route.geometry.coordinates);
    return true;
  } catch (error) {
    if (form.dataset.service === 'ride') {
      form.elements.miles.value = 0;
      if (form.elements.minutes) form.elements.minutes.value = 0;
      delete form.dataset.returnMiles; delete form.dataset.returnMinutes;
      calculateRide(form);
    }
    if (status) status.textContent = error.message || 'Route calculation is unavailable.';
    return false;
  }
}
function setupAddressAutocomplete(form, input) {
  if (input.dataset.autocompleteReady) return;
  input.dataset.autocompleteReady = '1';
  const suggestions = document.createElement('div');
  suggestions.className = 'address-suggestions'; suggestions.hidden = true;
  input.parentElement.append(suggestions);
  let timer;
  input.addEventListener('input', () => {
    delete input.dataset.lat; delete input.dataset.lon; clearTimeout(timer);
    if (form.dataset.service === 'ride') {
      form.elements.miles.value = 0;
      if (form.elements.minutes) form.elements.minutes.value = 0;
      delete form.dataset.returnMiles; delete form.dataset.returnMinutes;
      calculateRide(form);
    }
    const query = input.value.trim();
    if (query.length < 4) { suggestions.hidden = true; return; }
    timer = setTimeout(async () => {
      try {
        const places = await geocodeAddress(query);
        suggestions.replaceChildren();
        places.forEach(place => {
          const choice = document.createElement('button');
          choice.type = 'button'; choice.textContent = place.display_name;
          choice.addEventListener('click', () => {
            input.value = place.display_name;
            input.dataset.lat = place.lat; input.dataset.lon = place.lon;
            suggestions.hidden = true;
            if ([form.elements.pickup, ...form.querySelectorAll('[data-stop-address]'), form.elements.delivery].every(field => field?.dataset.lat)) calculateRoute(form);
          });
          suggestions.append(choice);
        });
        suggestions.hidden = !places.length;
      } catch { suggestions.hidden = true; }
    }, 850);
  });
  input.addEventListener('blur', () => setTimeout(() => { suggestions.hidden = true; }, 180));
}
document.querySelectorAll('[data-booking-form]').forEach(form => {
  form.querySelectorAll('[data-address]').forEach(input => setupAddressAutocomplete(form, input));
  if (form.dataset.service === 'ride') {
    const list = form.querySelector('[data-stops-list]'), add = form.querySelector('[data-add-stop]');
    const selection = form.querySelector('[data-add-stops-selection]');
    const fields = form.querySelector('[data-stops-fields]');
    const update = () => {
      list.querySelectorAll('[data-stop-row]').forEach((row, index) => { row.querySelector('[data-stop-label]').textContent = `Stop ${index + 1}`; });
      const count = list.querySelectorAll('[data-stop-row]').length;
      add.disabled = count >= 8;
      add.textContent = count ? '+ Add another stop' : '+ Add a stop — save 20%';
      if (selection) selection.value = count ? 'yes' : 'no';
    };
    add?.addEventListener('click', () => {
      const row = document.createElement('div'); row.className = 'form-grid'; row.dataset.stopRow = '1';
      const label = document.createElement('label'); label.className = 'form-wide';
      const heading = document.createElement('span'); heading.dataset.stopLabel = '1';
      const input = document.createElement('input'); input.name = 'stopAddress'; input.dataset.stopAddress = '1'; input.dataset.address = '1'; input.required = true; input.placeholder = 'Stop address';
      const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'button button-secondary'; remove.textContent = 'Remove stop';
      remove.addEventListener('click', () => { row.remove(); update(); form.elements.miles.value = 0; if (form.elements.minutes) form.elements.minutes.value = 0; delete form.dataset.returnMiles; delete form.dataset.returnMinutes; calculateRide(form); calculateRoute(form); });
      label.append(heading, input); row.append(label, remove); list.append(row);
      setupAddressAutocomplete(form, input); update();
      form.elements.miles.value = 0;
      if (form.elements.minutes) form.elements.minutes.value = 0;
      delete form.dataset.returnMiles; delete form.dataset.returnMinutes;
      calculateRide(form);
      input.focus();
    });
    update();
    selection?.addEventListener('change', () => {
      const enabled = selection.value === 'yes';
      if (fields) fields.hidden = !enabled;
      if (enabled && !list.querySelector('[data-stop-row]')) add.click();
      if (!enabled) { list.replaceChildren(); update(); }
      form.elements.miles.value = 0;
      if (form.elements.minutes) form.elements.minutes.value = 0;
      delete form.dataset.returnMiles; delete form.dataset.returnMinutes;
      calculateRide(form);
      if (form.elements.pickup?.value && form.elements.delivery?.value && !enabled) calculateRoute(form);
    });
  }
  form.querySelector('[data-route-calc]')?.addEventListener('click', () => calculateRoute(form));
});
// Local account demo. Replace with server-side authentication before public launch.
const HHT_USERS = 'hht-users';
const HHT_SESSION = 'hht-session';
// Change this before creating the owner/admin account. It is not secure in a static site.
const HHT_ADMIN_ACCESS_CODE = 'HHT-CHANGE-ME';
const readUsers = () => JSON.parse(localStorage.getItem(HHT_USERS) || '[]');
const saveUsers = (users) => localStorage.setItem(HHT_USERS, JSON.stringify(users));
function currentUser() { try { return JSON.parse(localStorage.getItem(HHT_SESSION) || 'null'); } catch { return null; } }
function setCurrentUser(user) { localStorage.setItem(HHT_SESSION, JSON.stringify(user)); }
async function signOut() {
  try { const client = await hhtSupabaseReady; await client.auth.signOut(); } catch (error) { console.warn(error); }
  localStorage.removeItem(HHT_SESSION);
  window.location.href = 'index.html';
}

function accountNavigation() {
  const nav = document.querySelector('.main-nav');
  if (!nav) return;
  nav.querySelectorAll('.account-link, .logout-button').forEach((item) => item.remove());
  const user = currentUser();
  if (!user) {
    if (!nav.querySelector('a[href="login.html"]')) {
      const login = document.createElement('a');
      login.className = 'account-link'; login.href = 'login.html'; login.textContent = 'Log in';
      nav.append(login);
    }
    if (!nav.querySelector('a[href="signup.html"]')) {
      const signup = document.createElement('a');
      signup.className = 'account-link'; signup.href = 'signup.html'; signup.textContent = 'Sign up';
      nav.append(signup);
    }
  } else {
    nav.querySelectorAll('a[href="login.html"], a[href="signup.html"]').forEach((link) => link.remove());
    const account = document.createElement('a');
    account.className = 'account-link';
    account.href = user.role === 'admin' ? 'admin.html' : 'portal.html';
    account.textContent = user.role === 'admin' ? 'Admin Dashboard' : `Hi, ${user.name.split(' ')[0]}`;
    nav.append(account);
  }
  if (user) {
    const logout = document.createElement('button');
    logout.className = 'logout-button'; logout.type = 'button'; logout.textContent = 'Log out';
    logout.addEventListener('click', signOut); nav.append(logout);
  }
}

function showAuthMessage(form, message, isError = true) {
  const area = form.querySelector('[data-auth-message]');
  if (!area) return;
  area.textContent = message; area.classList.toggle('is-success', !isError);
}

function initializeAuthPage() {
  const loginForm = document.querySelector('[data-login-form]');
  const signupForm = document.querySelector('[data-signup-form]');
  if (!loginForm || !signupForm) return;
  const tabButtons = document.querySelectorAll('[data-auth-tab]');
  tabButtons.forEach((button) => button.addEventListener('click', () => {
    const signUp = button.dataset.authTab === 'signup';
    signupForm.hidden = !signUp; loginForm.hidden = signUp;
    tabButtons.forEach((tab) => tab.classList.toggle('is-active', tab === button));
  }));
  const next = new URLSearchParams(location.search).get('next') || document.body.dataset.defaultNext || 'index.html';
  loginForm.addEventListener('submit', (event) => {
    event.preventDefault(); const data = Object.fromEntries(new FormData(loginForm));
    const user = readUsers().find((item) => item.email === data.email.trim().toLowerCase() && item.password === data.password);
    if (!user) { showAuthMessage(loginForm, 'That email or password does not match an account.'); return; }
    if (next === 'admin.html' && user.role !== 'admin') { showAuthMessage(loginForm, 'This account does not have admin access.'); return; }
    setCurrentUser({ id: user.id, name: user.name, email: user.email, role: user.role }); window.location.href = next;
  });
  signupForm.addEventListener('submit', (event) => {
    event.preventDefault(); const data = Object.fromEntries(new FormData(signupForm)); const email = data.email.trim().toLowerCase();
    if (data.password !== data.confirmPassword) { showAuthMessage(signupForm, 'Your passwords do not match.'); return; }
    if (readUsers().some((user) => user.email === email)) { showAuthMessage(signupForm, 'An account already exists for that email.'); return; }
    const role = data.adminCode === HHT_ADMIN_ACCESS_CODE ? 'admin' : 'customer';
    const user = { id: `HHTU-${Date.now()}`, name: data.name.trim(), email, password: data.password, role };
    saveUsers([...readUsers(), user]); setCurrentUser({ id: user.id, name: user.name, email: user.email, role: user.role });
    showAuthMessage(signupForm, role === 'admin' ? 'Admin account created. Opening the dashboard.' : 'Account created. Opening your account.', false);
    setTimeout(() => { window.location.href = next === 'admin.html' && role !== 'admin' ? 'index.html' : next; }, 500);
  });
}

const adminOnlyPage = location.pathname.toLowerCase().endsWith('/admin.html');
const driverOnlyPage = location.pathname.toLowerCase().endsWith('/driver.html');

// Supabase is the source of truth for staff access. Do not redirect from a
// stale or missing localStorage session before the cloud session is checked.
accountNavigation();
initializeAuthPage();

async function cloudProfile(client, user) {
  const { data, error } = await client.from('profiles').select('full_name, role').eq('id', user.id).single();
  if (error) throw error;
  return { id: user.id, name: data.full_name || user.email, email: user.email, role: data.role };
}

let hhtDispatchChannel;
let hhtDispatchPoll;
let hhtLastCloudOrderSignature = '';
function hhtOrderListSignature(orders) {
  return JSON.stringify(orders);
}
async function syncCloudOrders() {
  try {
    const client = await hhtSupabaseReady;
    const { data: { user } } = await client.auth.getUser();
    if (!user) {
      localStorage.removeItem(HHT_SESSION);
      accountNavigation();
      if (adminOnlyPage || driverOnlyPage) window.location.replace(`login.html?next=${driverOnlyPage ? 'driver.html' : 'admin.html'}`);
      return;
    }
    const profile = await cloudProfile(client, user);
    if ((adminOnlyPage || driverOnlyPage) && profile.role !== 'admin') { window.location.replace('index.html'); return; }
    setCurrentUser(profile);
    const { data, error } = await client.from('orders').select('*').order('created_at', { ascending: false });
    if (error) throw error;
    const dashboardNotice = document.querySelector('.dashboard-note');
    if (dashboardNotice) dashboardNotice.textContent = 'Live dispatch is connected. New ride and delivery requests update automatically.';
    const orders = (data || []).map((row) => ({ ...row.payload, id: row.id, status: row.status, total: Number(row.total), createdAt: new Date(row.created_at).toLocaleString() }));
    const signature = hhtOrderListSignature(orders);
    if (signature !== hhtLastCloudOrderSignature) {
      hhtLastCloudOrderSignature = signature;
      saveOrders(orders);
      renderAdmin();
      renderDriverOrders();
    }
    if (!hhtDispatchChannel && (adminOnlyPage || driverOnlyPage)) {
      hhtDispatchChannel = client.channel('hht-live-dispatch').on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, () => syncCloudOrders()).subscribe();
    }
    if (!hhtDispatchPoll && (adminOnlyPage || driverOnlyPage)) hhtDispatchPoll = window.setInterval(syncCloudOrders, 20000);
  } catch (error) {
    console.warn('Cloud order sync unavailable.', error);
    const dashboardNotice = document.querySelector('.dashboard-note');
    if (dashboardNotice) dashboardNotice.textContent = `Requests could not load: ${error.message || 'Connection unavailable'}. Please refresh or sign in again.`;
    const dashboardBody = document.querySelector('[data-admin-orders]');
    if (dashboardBody) dashboardBody.innerHTML = '<tr><td colspan="6">Requests are temporarily unavailable. Refresh this page to try again.</td></tr>';
  }
}

// Supabase replaces the earlier browser-only sign-in handlers while retaining the local UI.
document.addEventListener('submit', async (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement) || (!form.matches('[data-login-form]') && !form.matches('[data-signup-form]'))) return;
  event.preventDefault(); event.stopImmediatePropagation();
  const data = Object.fromEntries(new FormData(form));
  const next = new URLSearchParams(location.search).get('next') || document.body.dataset.defaultNext || 'index.html';
  try {
    const client = await hhtSupabaseReady;
    if (form.matches('[data-signup-form]')) {
      if (data.password !== data.confirmPassword) { showAuthMessage(form, 'Your passwords do not match.'); return; }
      const { data: result, error } = await client.auth.signUp({ email: data.email.trim(), password: data.password, options: { data: { full_name: data.name.trim() } } });
      if (error) throw error;
      if (!result.session) { showAuthMessage(form, 'Check your email to confirm your new account, then log in.', false); return; }
      const profile = await cloudProfile(client, result.user);
      setCurrentUser(profile);
      showAuthMessage(form, 'Account created. Opening your account.', false);
      setTimeout(() => { window.location.href = next === 'admin.html' && profile.role !== 'admin' ? 'index.html' : next; }, 450);
    } else {
      const { data: result, error } = await client.auth.signInWithPassword({ email: data.email.trim(), password: data.password });
      if (error) throw error;
      const profile = await cloudProfile(client, result.user);
      if (next === 'admin.html' && profile.role !== 'admin') { showAuthMessage(form, 'This account does not have admin access.'); return; }
      const destination = profile.role === 'admin' && next === 'index.html' ? 'admin.html' : next;
      setCurrentUser(profile); window.location.href = destination;
    }
  } catch (error) { showAuthMessage(form, error.message || 'We could not complete that request.'); }
}, true);

syncCloudOrders();

function escapePortalText(value) {
  return String(value ?? '').replace(/[&<>'"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character]);
}

async function renderCustomerPortal() {
  const container = document.querySelector('[data-portal-orders]');
  if (!container) return;
  const welcome = document.querySelector('[data-portal-welcome]');
  try {
    const client = await hhtSupabaseReady;
    const { data: { user } } = await client.auth.getUser();
    if (!user) { window.location.replace('login.html?next=portal.html'); return; }
    const profile = await cloudProfile(client, user);
    setCurrentUser(profile);
    welcome.textContent = `Welcome back, ${profile.name.split(' ')[0]}. Here are your saved requests.`;
    const { data, error } = await client.from('orders').select('*').eq('user_id', user.id).order('created_at', { ascending: false });
    if (error) throw error;
    if (!data?.length) { container.innerHTML = '<p>You have no saved ride or package requests yet.</p>'; return; }
    container.innerHTML = data.map((row) => {
      const order = row.payload || {};
      const label = row.service === 'package' ? 'Package delivery' : 'Ride request';
      const destination = order.delivery || 'Destination unavailable';
      const price = row.total == null ? 'Quote pending' : money(row.total);
      const canCancel = ['Requested', 'Accepted'].includes(row.status);
      return `<article class="portal-order"><div><h3>${label} <i class="status-pill">${escapePortalText(row.status)}</i></h3><p><strong>Order:</strong> ${escapePortalText(row.id)}</p><p><strong>From:</strong> ${escapePortalText(order.pickup)}</p><p><strong>To:</strong> ${escapePortalText(destination)}</p><p><strong>Requested:</strong> ${new Date(row.created_at).toLocaleDateString()}</p>${order.cancellationNote ? `<p class="order-note"><strong>Cancellation/rejection note:</strong> ${escapePortalText(order.cancellationNote)}</p>` : ''}</div><div class="portal-order-actions"><strong class="portal-order-total">${price}</strong>${canCancel ? `<button class="button button-danger" type="button" data-cancel-order="${escapePortalText(row.id)}">Cancel request</button>` : ''}</div></article>`;
    }).join('');
    container.querySelectorAll('[data-cancel-order]').forEach((button) => button.addEventListener('click', async () => {
      const orderId = button.dataset.cancelOrder;
      const cancellationNote = window.prompt('Please enter the reason you are cancelling this request:')?.trim();
      if (!cancellationNote) { window.alert('A cancellation note is required.'); return; }
      if (!window.confirm('Cancel this request?')) return;
      button.disabled = true;
      try {
        const row = data.find((savedRow) => savedRow.id === orderId);
        const updatedPayload = { ...(row?.payload || {}), status: 'Cancelled', cancellationNote, cancelledBy: 'Customer', cancelledAt: new Date().toLocaleString() };
        const { error: cancelError } = await client.from('orders').update({ status: 'Cancelled', payload: updatedPayload }).eq('id', orderId).eq('user_id', user.id);
        if (cancelError) throw cancelError;
        const localOrders = readOrders();
        const localOrder = localOrders.find((savedOrder) => savedOrder.id === orderId);
        if (localOrder) { Object.assign(localOrder, updatedPayload); saveOrders(localOrders); }
        sendOrderNotification({ ...updatedPayload, id: row.id, service: row.service, status: 'Cancelled', total: row.total }, 'customer_cancelled').catch((notificationError) => console.warn('Cancellation notification unavailable.', notificationError));
        await renderCustomerPortal();
      } catch (cancelError) {
        button.disabled = false;
        window.alert('We could not cancel this request. Please contact Hustle Hall Transport for assistance.');
        console.warn('Cancellation unavailable.', cancelError);
      }
    }));
  } catch (error) {
    welcome.textContent = 'We could not load your account history.';
    container.innerHTML = '<p>Please refresh the page or log in again.</p>';
    console.warn(error);
  }
}

renderCustomerPortal();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('service-worker.js').catch((error) => console.warn('Offline app setup failed.', error));
  });
}

function addInstagramFooterLink() {
  let footer = document.querySelector('.site-footer');
  if (!footer) {
    footer = document.createElement('footer');
    footer.className = 'site-footer';
    footer.innerHTML = '<div class="container footer-content"><p>Powered by ALLMOVINGPARTS LLC</p></div>';
    document.body.append(footer);
  }
  const content = footer.querySelector('.footer-content') || footer;
  if (content.querySelector('.footer-social')) return;
  const socials = [
    {
      href: 'https://www.instagram.com/HustleHallTransport/',
      label: 'Follow Hustle Hall Transport on Instagram',
      className: 'footer-instagram',
      content: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.3 2h9.4A5.3 5.3 0 0 1 22 7.3v9.4a5.3 5.3 0 0 1-5.3 5.3H7.3A5.3 5.3 0 0 1 2 16.7V7.3A5.3 5.3 0 0 1 7.3 2Zm-.2 2A3.1 3.1 0 0 0 4 7.1v9.8A3.1 3.1 0 0 0 7.1 20h9.8a3.1 3.1 0 0 0 3.1-3.1V7.1A3.1 3.1 0 0 0 16.9 4H7.1Zm9.1 1.5a1.3 1.3 0 1 1 0 2.6 1.3 1.3 0 0 1 0-2.6ZM12 6.5A5.5 5.5 0 1 1 6.5 12 5.5 0 0 1 12 6.5Zm0 2A3.5 3.5 0 1 0 15.5 12 3.5 3.5 0 0 0 12 8.5Z"/></svg><span>@HustleHallTransport</span>'
    },
    {
      href: 'https://www.facebook.com/share/14rNvH3HnKH/?mibextid=wwXIfr',
      label: 'Follow Hustle Hall Transport on Facebook',
      className: 'footer-facebook',
      content: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13.5 21v-8h2.7l.4-3h-3.1V8.1c0-.9.3-1.5 1.6-1.5h1.7V3.9c-.3 0-1.3-.1-2.4-.1-2.4 0-4.1 1.5-4.1 4.2v2H7.5v3h2.8v8h3.2Z"/></svg><span>Hustle Hall Transport</span>'
    }
  ];
  socials.forEach(({ href, label, className, content: socialContent }) => {
    const link = document.createElement('a');
    link.className = `footer-social ${className}`;
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener';
    link.setAttribute('aria-label', label);
    link.innerHTML = socialContent;
    content.append(link);
  });
}

addInstagramFooterLink();

document.querySelectorAll('a[href="package-booking.html"]').forEach((link) => {
  link.childNodes.forEach((node) => {
    if (node.nodeType === Node.TEXT_NODE) node.nodeValue = node.nodeValue.replace('Send a Package', 'Start a Delivery');
  });
});

document.querySelectorAll('.page-title').forEach((title) => {
  if (title.textContent.trim() === 'Send a package.') title.textContent = 'Start a delivery.';
});

const packageSizeSelect = document.querySelector('select[name="packageSize"]');
if (packageSizeSelect && !document.querySelector('.package-size-guide')) {
  const detailsSection = packageSizeSelect.closest('section');
  const formGrid = detailsSection?.querySelector('.form-grid');
  const descriptionField = document.querySelector('input[name="description"]')?.closest('label');
  detailsSection?.classList.add('package-details-section');
  if (descriptionField && formGrid) {
    descriptionField.classList.add('form-wide');
    formGrid.prepend(descriptionField);
  }
  detailsSection?.insertAdjacentHTML('beforebegin', '<aside class="package-size-guide package-guide-card"><p class="eyebrow">Choose the right size</p><h2>Package size guide</h2><div><span><b>Small - $5</b>All small food deliveries, documents, medications, and other hand-sized items.</span><span><b>Medium - $10</b>Grocery bags, shoeboxes, retail purchases, and medium boxes.</span><span><b>Large - $20</b>Large boxes, multiple bags, and bulky items that fit safely in a standard vehicle.</span><span><b>Extra Large - from $50</b>Appliances, furniture, and other oversized items.</span></div></aside>');
}



/* Hustle Hall customer reviews */
function escapeReviewHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'
  }[char]));
}

function reviewStars(rating) {
  const safeRating = Math.max(1, Math.min(5, Number(rating) || 0));
  return `<span class="review-stars" aria-label="${safeRating} out of 5 stars">${'★'.repeat(safeRating)}${'☆'.repeat(5 - safeRating)}</span>`;
}

function reviewDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

async function loadPublicReviews() {
  const target = document.querySelector('[data-public-reviews]');
  if (!target) return;
  try {
    const client = await hhtSupabaseReady;
    const { data, error } = await client
      .from('reviews')
      .select('id,customer_name,rating,service,review_text,recommend,created_at')
      .eq('status', 'approved')
      .order('created_at', { ascending: false })
      .limit(24);
    if (error) throw error;
    if (!data?.length) {
      target.innerHTML = '<div class="review-empty"><h3>No published reviews yet.</h3><p>Be the first customer to share your experience with Hustle Hall.</p></div>';
      return;
    }
    target.innerHTML = data.map((review) => `
      <article class="customer-review-card">
        ${reviewStars(review.rating)}
        <blockquote>“${escapeReviewHtml(review.review_text)}”</blockquote>
        <div class="review-meta">
          <strong>${escapeReviewHtml(review.customer_name || 'Hustle Hall Customer')}</strong>
          <span>${escapeReviewHtml(review.service)}${reviewDate(review.created_at) ? ' · ' + escapeReviewHtml(reviewDate(review.created_at)) : ''}</span>
          ${review.recommend ? '<small>Would recommend Hustle Hall</small>' : ''}
        </div>
      </article>
    `).join('');
  } catch (error) {
    console.warn('Public reviews unavailable.', error);
    target.innerHTML = '<div class="review-empty"><h3>Reviews are coming soon.</h3><p>You can still use the form to share your feedback.</p></div>';
  }
}

const reviewForm = document.querySelector('[data-review-form]');
if (reviewForm) {
  reviewForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const message = reviewForm.querySelector('[data-review-message]');
    const submit = reviewForm.querySelector('[type="submit"]');
    const data = Object.fromEntries(new FormData(reviewForm));
    if (data.company) return;
    const rating = Number(data.rating);
    const reviewText = String(data.review_text || '').trim();
    const customerName = String(data.customer_name || '').trim();
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      message.textContent = 'Please choose a star rating.';
      message.classList.remove('is-success');
      return;
    }
    if (reviewText.length < 10 || reviewText.length > 1200) {
      message.textContent = 'Please enter a review between 10 and 1,200 characters.';
      message.classList.remove('is-success');
      return;
    }
    submit.disabled = true;
    submit.textContent = 'Submitting…';
    message.textContent = '';
    message.classList.remove('is-success');
    try {
      const client = await hhtSupabaseReady;
      const { error } = await client.from('reviews').insert({
        customer_name: customerName || null,
        rating,
        service: String(data.service || ''),
        review_text: reviewText,
        recommend: data.recommend === 'yes',
        status: 'pending'
      });
      if (error) throw error;
      reviewForm.reset();
      message.textContent = 'Thank you for riding with Hustle Hall! Your review was submitted and will appear after approval.';
      message.classList.add('is-success');
    } catch (error) {
      console.warn('Review submission unavailable.', error);
      message.textContent = 'We could not submit your review right now. Please try again shortly.';
    } finally {
      submit.disabled = false;
      submit.textContent = 'Submit Review';
    }
  });
}

async function loadAdminReviews() {
  const body = document.querySelector('[data-admin-reviews]');
  if (!body) return;
  const message = document.querySelector('[data-admin-review-message]');
  try {
    const client = await hhtSupabaseReady;
    const { data: authData } = await client.auth.getUser();
    if (!authData?.user) {
      body.innerHTML = '<tr><td colspan="6">Sign in as an administrator to manage reviews.</td></tr>';
      return;
    }
    const { data, error } = await client.from('reviews').select('*').order('created_at', { ascending: false });
    if (error) throw error;
    body.innerHTML = data?.length ? data.map((review) => `
      <tr>
        <td>${escapeReviewHtml(review.customer_name || 'Anonymous')}<br><small>${escapeReviewHtml(reviewDate(review.created_at))}</small></td>
        <td>${reviewStars(review.rating)}</td>
        <td>${escapeReviewHtml(review.service)}</td>
        <td class="admin-review-copy">${escapeReviewHtml(review.review_text)}</td>
        <td><span class="review-status review-status-${escapeReviewHtml(review.status)}">${escapeReviewHtml(review.status)}</span></td>
        <td><div class="review-admin-actions">
          <button class="button button-small" type="button" data-review-action="approved" data-review-id="${review.id}" ${review.status === 'approved' ? 'disabled' : ''}>Approve</button>
          <button class="button button-small button-secondary" type="button" data-review-action="hidden" data-review-id="${review.id}" ${review.status === 'hidden' ? 'disabled' : ''}>Hide</button>
          <button class="review-delete-button" type="button" data-review-action="delete" data-review-id="${review.id}">Delete</button>
        </div></td>
      </tr>
    `).join('') : '<tr><td colspan="6">No customer reviews yet.</td></tr>';
    body.querySelectorAll('[data-review-action]').forEach((button) => {
      button.addEventListener('click', async () => {
        const id = button.dataset.reviewId;
        const action = button.dataset.reviewAction;
        button.disabled = true;
        if (message) message.textContent = '';
        try {
          let result;
          if (action === 'delete') {
            if (!window.confirm('Delete this review permanently?')) { button.disabled = false; return; }
            result = await client.from('reviews').delete().eq('id', id);
          } else {
            result = await client.from('reviews').update({
              status: action,
              moderated_at: new Date().toISOString(),
              moderated_by: authData.user.id
            }).eq('id', id);
          }
          if (result.error) throw result.error;
          if (message) {
            message.textContent = action === 'delete' ? 'Review deleted.' : `Review marked ${action}.`;
            message.classList.add('is-success');
          }
          await loadAdminReviews();
        } catch (error) {
          console.warn('Review moderation unavailable.', error);
          if (message) {
            message.textContent = 'That review could not be updated. Please check your admin access and try again.';
            message.classList.remove('is-success');
          }
          button.disabled = false;
        }
      });
    });
  } catch (error) {
    console.warn('Admin reviews unavailable.', error);
    body.innerHTML = '<tr><td colspan="6">Review moderation is unavailable until the reviews database setup is active.</td></tr>';
  }
}

const refreshReviewsButton = document.querySelector('[data-refresh-reviews]');
if (refreshReviewsButton) refreshReviewsButton.addEventListener('click', loadAdminReviews);
loadPublicReviews();
if (document.querySelector('[data-admin-reviews]')) window.setTimeout(loadAdminReviews, 800);

function addCustomerQuickActions() {
  const customerPages = ['/', '/index.html', '/ride-booking.html', '/package-booking.html', '/tracking.html', '/reviews.html', '/faq.html', '/business-contact.html'];
  if (!customerPages.includes(location.pathname)) return;
  if (document.querySelector('.customer-quick-actions')) return;
  const bar = document.createElement('nav');
  bar.className = 'customer-quick-actions';
  bar.setAttribute('aria-label', 'Quick customer actions');
  bar.innerHTML = '<a href="ride-booking.html">Book a ride</a><a href="package-booking.html">Start delivery</a><a href="sms:+12398001380?body=Hi%20Hustle%20Hall%20Transport%2C%20I%20need%20help%20with%20a%20ride%20or%20delivery.">Text us</a>';
  document.body.append(bar);
}

addCustomerQuickActions();


/* Exact-date multi-day calendar */
function enableExactMultiDayCalendar() {
  const form = document.querySelector('[data-booking-form][data-service="ride"]');
  const multiFields = form?.querySelector('[data-multi-ride-fields]');
  if (!form || !multiFields || form.querySelector('[data-exact-service-calendar]')) return;
  const start = form.elements.startDate;
  const end = form.elements.endDate;
  if (!start || !end) return;
  start.closest('label')?.classList.add('exact-date-source');
  end.closest('label')?.classList.add('exact-date-source');
  form.insertAdjacentHTML('beforeend', '<input type="hidden" name="selectedDates"><input type="hidden" name="selectedDateSummary">');
  const picker = document.createElement('section');
  picker.className = 'exact-date-picker';
  picker.hidden = true;
  picker.innerHTML = '<h3>Choose your exact service days</h3><p>Select individual days, such as Monday and Wednesday, or choose every day in a date range.</p><div class="exact-date-mode"><label><input type="radio" name="exactDateMode" value="specific" checked> Individual dates</label><label><input type="radio" name="exactDateMode" value="range"> Every day in a range</label></div><div class="exact-date-calendar" data-exact-service-calendar></div><p class="exact-date-summary" data-exact-date-summary aria-live="polite">Select the dates you need service.</p>';
  multiFields.insertAdjacentElement('afterend', picker);
  const style = document.createElement('style');
  style.textContent = '.exact-date-source{display:none!important}.exact-date-picker{margin:1rem 0;padding:1rem;border:1px solid #e5e7eb;border-radius:16px;background:#fff}.exact-date-picker h3{margin:0;color:#241820}.exact-date-picker p{color:#59606b;line-height:1.5}.exact-date-mode{display:flex;flex-wrap:wrap;gap:.75rem 1.25rem;margin:1rem 0}.exact-date-mode label{display:flex;align-items:center;gap:.4rem;font-weight:700}.exact-date-calendar{max-width:430px;padding:1rem;border:1px solid #e5e7eb;border-radius:14px;background:#fff}.exact-date-header{display:flex;justify-content:space-between;align-items:center;margin-bottom:.75rem}.exact-date-header button{width:36px;height:36px;border:1px solid #d8dce3;border-radius:9px;background:#fff;font-size:1.5rem;cursor:pointer}.exact-date-weekdays,.exact-date-grid{display:grid;grid-template-columns:repeat(7,1fr);gap:.35rem;text-align:center}.exact-date-weekdays{margin-bottom:.35rem;color:#68707b;font-size:.75rem;font-weight:800}.exact-date-day{aspect-ratio:1;min-height:36px;border:1px solid transparent;border-radius:9px;background:#f6f7f9;color:#241820;font-weight:800;cursor:pointer}.exact-date-day:hover,.exact-date-day:focus-visible{border-color:#d91f73;outline:none}.exact-date-day.is-selected{background:#d91f73;color:#fff}.exact-date-summary{font-weight:750!important}@media(max-width:520px){.exact-date-calendar{padding:.75rem}.exact-date-grid{gap:.22rem}.exact-date-day{min-height:34px}}';
  document.head.append(style);
  const selected = new Set();
  let mode = 'specific';
  let month = new Date(); month.setDate(1);
  const key = (d) => d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
  const parse = (value) => new Date(value + 'T12:00:00');
  const friendly = (value) => parse(value).toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'});
  const dates = () => [...selected].sort();
  const sync = () => {
    const values = dates();
    form.elements.selectedDates.value = values.join(',');
    form.elements.selectedDateSummary.value = values.map(friendly).join(', ');
    if (values.length) {
      const calculatedEnd = parse(values[0]); calculatedEnd.setDate(calculatedEnd.getDate()+values.length-1);
      start.value = values[0]; end.value = key(calculatedEnd);
      if (form.elements.date) form.elements.date.value = values[0];
    } else { start.value=''; end.value=''; }
    picker.querySelector('[data-exact-date-summary]').textContent = values.length ? values.length + ' service day' + (values.length===1?'':'s') + ' selected: ' + values.map(friendly).join(', ') + '.' : 'Select the dates you need service.';
    form.dispatchEvent(new Event('input',{bubbles:true}));
  };
  const chooseRange = (a,b) => { selected.clear(); for(let d=parse(a), last=parse(b); d<=last; d.setDate(d.getDate()+1)) selected.add(key(d)); };
  const render = () => {
    const first = new Date(month.getFullYear(),month.getMonth(),1); const lastDay = new Date(month.getFullYear(),month.getMonth()+1,0).getDate();
    const cells = Array.from({length:first.getDay()},()=>'<span></span>');
    for(let day=1;day<=lastDay;day+=1){const value=key(new Date(month.getFullYear(),month.getMonth(),day));cells.push('<button type="button" class="exact-date-day'+(selected.has(value)?' is-selected':'')+'" data-exact-date="'+value+'" aria-pressed="'+selected.has(value)+'">'+day+'</button>');}
    picker.querySelector('[data-exact-service-calendar]').innerHTML = '<div class="exact-date-header"><button type="button" data-exact-prev aria-label="Previous month">‹</button><strong>'+month.toLocaleDateString(undefined,{month:'long',year:'numeric'})+'</strong><button type="button" data-exact-next aria-label="Next month">›</button></div><div class="exact-date-weekdays"><span>Sun</span><span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span></div><div class="exact-date-grid">'+cells.join('')+'</div>';
    picker.querySelector('[data-exact-prev]').addEventListener('click',()=>{month.setMonth(month.getMonth()-1);render();});
    picker.querySelector('[data-exact-next]').addEventListener('click',()=>{month.setMonth(month.getMonth()+1);render();});
    picker.querySelectorAll('[data-exact-date]').forEach((button)=>button.addEventListener('click',()=>{const value=button.dataset.exactDate;const savedDates=new Set(String(form.elements.selectedDates.value||'').split(',').filter(Boolean));selected.clear();savedDates.forEach((date)=>selected.add(date));if(mode==='specific'){selected.has(value)?selected.delete(value):selected.add(value);}else if(selected.size!==1){selected.clear();selected.add(value);}else{const firstDate=[...selected][0];chooseRange(firstDate<value?firstDate:value,firstDate<value?value:firstDate);}sync();render();}));
  };
  const refresh = () => { picker.hidden = form.elements.rideType?.value !== 'multi'; };
  form.elements.rideType?.addEventListener('change',refresh);
  picker.querySelectorAll('input[name="exactDateMode"]').forEach((radio)=>radio.addEventListener('change',()=>{mode=radio.value;selected.clear();sync();render();}));
  render(); refresh();
}
enableExactMultiDayCalendar();
/* Admin invoice editor */
function hhtEditInvoice(orderId) {
  const order = readOrders().find((item) => item.id === orderId);
  if (!order) return;

  const amount = (value) => Number(value || 0).toFixed(2);
  const dialog = document.createElement('dialog');

  dialog.className = 'order-details-dialog invoice-editor-dialog';
  dialog.innerHTML = `
    <form method="dialog">
      <div class="order-details-header">
        <div>
          <p class="eyebrow">Admin invoice editor</p>
          <h2>${escapePortalText(order.id)}</h2>
        </div>
        <button type="button" class="order-details-close" aria-label="Close">&times;</button>
      </div>

      <p>Update the invoice amounts and payment status.</p>

      <div class="form-grid">
        <label>Base / service fee
          <input name="base" type="number" min="0" step="0.01" value="${amount(order.base)}">
        </label>

        <label>Mileage charge
          <input name="mileage" type="number" min="0" step="0.01" value="${amount(order.mileCharge)}">
        </label>

        <label>Time charge
          <input name="timeCharge" type="number" min="0" step="0.01" value="${amount(order.minuteCharge)}">
        </label>

        <label>Distance surcharge
          <input name="surcharge" type="number" min="0" step="0.01" value="${amount(order.surcharge)}">
        </label>

        <label>Promo discount
          <input name="discount" type="number" min="0" step="0.01" value="${amount(order.promoDiscount)}">
        </label>

        <label>Payment status
          <select name="paymentStatus">
            <option>Awaiting payment</option>
            <option>Pay in Person</option>
            <option>Paid</option>
            <option>Approval pending</option>
          </select>
        </label>

        <label class="form-wide">Invoice note
          <textarea name="invoiceNote" rows="3">${escapePortalText(order.invoiceNote || '')}</textarea>
        </label>
      </div>

      <p class="invoice-calculation">
        Invoice total: <strong data-invoice-total></strong>
      </p>

      <p class="status-note-error" aria-live="polite"></p>

      <div class="order-details-actions">
        <button type="button" class="button button-secondary" data-cancel>Cancel</button>
        <button type="submit" class="button button-primary">Save invoice</button>
      </div>
    </form>
  `;

  document.body.append(dialog);

  const form = dialog.querySelector('form');
  form.elements.paymentStatus.value = order.paymentStatus || 'Awaiting payment';

  const calculate = () => {
    const total = Math.max(
      0,
      Number(form.elements.base.value || 0) +
      Number(form.elements.mileage.value || 0) +
      Number(form.elements.timeCharge.value || 0) +
      Number(form.elements.surcharge.value || 0) -
      Number(form.elements.discount.value || 0)
    );

    form.querySelector('[data-invoice-total]').textContent = money(total);
    return total;
  };

  form.querySelectorAll('input').forEach((input) => {
    input.addEventListener('input', calculate);
  });

  calculate();

  const close = () => dialog.close();

  dialog.querySelector('.order-details-close').addEventListener('click', close);
  dialog.querySelector('[data-cancel]').addEventListener('click', close);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();

    const total = calculate();

    const updated = {
      ...order,
      base: Number(form.elements.base.value || 0),
      mileCharge: Number(form.elements.mileage.value || 0),
      minuteCharge: Number(form.elements.timeCharge.value || 0),
      surcharge: Number(form.elements.surcharge.value || 0),
      promoDiscount: Number(form.elements.discount.value || 0),
      total,
      paymentStatus: form.elements.paymentStatus.value,
      invoiceNote: form.elements.invoiceNote.value.trim(),
      invoiceEditedAt: new Date().toLocaleString()
    };

    const save = form.querySelector('[type="submit"]');
    save.disabled = true;
    save.textContent = 'Saving…';

    try {
      const client = await hhtSupabaseReady;

      const { error } = await client
        .from('orders')
        .update({
          status: updated.status,
          total: updated.total,
          payload: updated
        })
        .eq('id', updated.id);

      if (error) throw error;

      const orders = readOrders();
      const index = orders.findIndex((item) => item.id === updated.id);

      if (index >= 0) orders[index] = updated;

      saveOrders(orders);
      renderAdmin();
      close();
    } catch (error) {
      form.querySelector('.status-note-error').textContent =
        'Invoice could not be saved. Check your connection and admin access.';

      save.disabled = false;
      save.textContent = 'Save invoice';
    }
  });

  dialog.addEventListener('close', () => dialog.remove());
  dialog.showModal();
}



/* Combined invoice support */
function hhtInvoiceCustomerKey(order) {
  const phone = String(order.phone || '').replace(/\D/g, '');
  if (phone) return `phone:${phone}`;
  const email = String(order.email || '').trim().toLowerCase();
  return email ? `email:${email}` : '';
}

function hhtInvoiceText(value) {
  return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function hhtInvoiceCustomerKey(order) {
  const phone = String(order.phone || '').replace(/\D/g, '');
  if (phone) return `phone:` + phone;
  const email = String(order.email || '').trim().toLowerCase();
  return email ? `email:` + email : '';
}

function hhtInvoiceLastName(order) {
  const words = hhtInvoiceText(order.customerName).split(' ').filter(Boolean);
  return words.length > 1 ? words.at(-1) : '';
}

function hhtInvoicePostedDate(order) {
  const value = order.createdAt || order.created_at || '';
  const date = new Date(value);
  if (!Number.isNaN(date.getTime())) return date.toISOString().slice(0, 10);
  return hhtInvoiceText(value).split(',')[0];
}

function hhtInvoiceServiceDays(order) {
  if (order.rideType === 'round') return `Outbound ${order.date || 'Not scheduled'} at ${order.time || 'TBD'}; return ${order.returnDate || 'Not scheduled'} at ${order.returnTime || 'TBD'}`;
  const dates = order.selectedDates || order.serviceDates || order.dates || [];
  if (Array.isArray(dates) && dates.length) return dates.join(', ');
  if (typeof dates === 'string' && dates.trim()) return dates;
  return [order.date, order.time].filter(Boolean).join(' at ') || 'Not scheduled';
}

function hhtInvoiceMatchReasons(primary, candidate) {
  const reasons = [];
  const primaryCustomer = hhtInvoiceCustomerKey(primary);
  const candidateCustomer = hhtInvoiceCustomerKey(candidate);
  if (primaryCustomer && primaryCustomer === candidateCustomer) reasons.push('same customer contact');

  const primaryLastName = hhtInvoiceLastName(primary);
  if (primaryLastName && primaryLastName === hhtInvoiceLastName(candidate)) reasons.push('same last name');

  const primaryDestination = hhtInvoiceText(primary.delivery);
  if (primaryDestination && primaryDestination === hhtInvoiceText(candidate.delivery)) reasons.push('same drop-off');

  const primaryPromo = hhtInvoiceText(primary.promoCode);
  if (primaryPromo && primaryPromo === hhtInvoiceText(candidate.promoCode)) reasons.push('same promo code');

  const primaryPostedDate = hhtInvoicePostedDate(primary);
  if (primaryPostedDate && primaryPostedDate === hhtInvoicePostedDate(candidate)) reasons.push('same posted date');
  return reasons;
}

function hhtInvoiceItem(order) {
  return {
    id: order.id,
    service: order.service === 'package' ? 'Package delivery' : 'Ride',
    customerName: order.customerName || 'Customer',
    pickup: order.pickup || 'Not provided',
    delivery: order.delivery || 'Not provided',
    postedAt: order.createdAt || '',
    serviceDays: hhtInvoiceServiceDays(order),
    promoCode: order.promoCode || '',
    promoDiscount: Number(order.promoDiscount || 0),
    total: Number(order.total || 0)
  };
}

function hhtRenderCombinedInvoice() {
  const target = document.querySelector('[data-receipt]');
  const orderId = new URLSearchParams(location.search).get('id');
  const order = readOrders().find((item) => item.id === orderId);
  const invoice = order?.combinedInvoice;
  if (!target || !invoice) return;

  const items = Array.isArray(invoice.items) ? invoice.items : [];
  target.innerHTML = `<p class="eyebrow">AllMovingParts LLC</p>
    <h1>Combined invoice</h1>
    <p class="receipt-id">` + escapePortalText(invoice.id || order.id) + `</p>
    <p>Created ` + escapePortalText(invoice.createdAt || order.createdAt || '') + `</p>
    <hr>
    <div class="detail-list">
      <div><span>Lead invoice</span><strong>` + escapePortalText(order.id) + `</strong></div>
      <div><span>Payment status</span><strong>` + escapePortalText(invoice.paymentStatus || order.paymentStatus || 'Awaiting payment') + `</strong></div>
      <div><span>Included services</span><strong>` + items.length + `</strong></div>
    </div>
    <hr>
    <h2>Service report</h2>
    ` + items.map((item) => `<section class="combined-invoice-item"><div class="receipt-row"><span><strong>` + escapePortalText(item.id) + `</strong> · ` + escapePortalText(item.service || 'Service') + `</span><strong>` + money(item.total) + `</strong></div><div class="detail-list"><div><span>Customer</span><strong>` + escapePortalText(item.customerName || 'Customer') + `</strong></div><div><span>Posted</span><strong>` + escapePortalText(item.postedAt || 'Not available') + `</strong></div><div><span>Service day / time</span><strong>` + escapePortalText(item.serviceDays || 'Not scheduled') + `</strong></div><div><span>Promo</span><strong>` + escapePortalText(item.promoCode || 'None') + (item.promoDiscount ? ` (-` + money(item.promoDiscount) + `)` : '') + `</strong></div><div><span>Pickup</span><strong>` + escapePortalText(item.pickup || 'Not provided') + `</strong></div><div><span>Drop-off</span><strong>` + escapePortalText(item.delivery || 'Not provided') + `</strong></div></div></section>`).join('') + `
    <div class="receipt-row receipt-total"><span>Combined total</span><strong>` + money(invoice.total) + `</strong></div>
    ` + (invoice.note ? `<p><strong>Invoice note:</strong> ` + escapePortalText(invoice.note) + `</p>` : '') + `
    <hr><p><strong>Hustle Hard. Deliver Smart.</strong><br>239-800-1380<br>Powered by ALLMOVINGPARTS LLC</p>`;
}
hhtRenderCombinedInvoice();

async function hhtCreateInvoicePaymentLink(order) {
  const response = await fetch('/api/create-checkout-session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ order })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.url) throw new Error(data.error || 'Stripe payment link could not be created.');
  return data.url;
}

function hhtEnsureQrCode() {
  if (window.QRCode) return Promise.resolve();
  if (window.hhtQrCodeLoading) return window.hhtQrCodeLoading;
  window.hhtQrCodeLoading = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/qrcodejs@1.0.0/qrcode.min.js';
    script.onload = resolve;
    script.onerror = () => reject(new Error('The QR code tool could not be loaded.'));
    document.head.append(script);
  });
  return window.hhtQrCodeLoading;
}

async function hhtShowInvoicePaymentLink(panel, url) {
  const link = panel.querySelector('[data-invoice-payment-link]');
  const qr = panel.querySelector('[data-invoice-payment-qr]');
  const qrStatus = panel.querySelector('[data-invoice-qr-status]');
  link.href = url;
  link.hidden = false;
  qr.hidden = false;
  qr.replaceChildren();
  await hhtEnsureQrCode();
  new window.QRCode(qr, {
    text: url,
    width: 220,
    height: 220,
    colorDark: '#171017',
    colorLight: '#ffffff',
    correctLevel: window.QRCode.CorrectLevel.M
  });
  qrStatus.textContent = 'Scan this QR code to open the same secure Stripe checkout on your phone.';
}

function hhtAttachInvoicePayments() {
  const target = document.querySelector('[data-receipt]');
  const orderId = new URLSearchParams(location.search).get('id');
  const order = readOrders().find((item) => item.id === orderId);
  if (!target || !order || target.querySelector('[data-invoice-payment-panel]')) return;

  const combinedInvoice = order.combinedInvoice;
  const paymentStatus = combinedInvoice?.paymentStatus || order.paymentStatus || 'Not paid';
  const cannotPayYet = !combinedInvoice && (order.quotePending || order.status === 'Pending Approval');
  const isPaid = paymentStatus === 'Paid';
  const isCancelled = ['Cancelled', 'Rejected'].includes(order.status);

  const panel = document.createElement('section');
  panel.className = 'invoice-payment-panel';
  panel.dataset.invoicePaymentPanel = 'true';

  if (isPaid) {
    panel.innerHTML = '<hr><h2>Payment received</h2><p>This invoice is marked paid. Thank you for choosing AllMovingParts LLC.</p>';
    target.append(panel);
    return;
  }

  const invoiceRef = order.invoiceRef || (order.invoice?.token ? {hostOrderId: order.id, token: order.invoice.token} : null);
  if (invoiceRef?.hostOrderId && invoiceRef.token) {
    const url = new URL('/invoice.html', location.origin);
    url.searchParams.set('id', invoiceRef.hostOrderId);
    url.searchParams.set('token', invoiceRef.token);
    const heading = document.createElement('h2');
    heading.textContent = 'Pay through your invoice';
    const link = document.createElement('a');
    link.className = 'button button-primary';
    link.href = url.href;
    link.textContent = 'Open invoice and payment link';
    panel.append(heading, link);
    target.append(panel);
    return;
  }

  if (cannotPayYet || isCancelled) {
    panel.innerHTML = '<hr><h2>Online payment unavailable</h2><p>This invoice must be approved before a Stripe payment link can be created.</p>';
    target.append(panel);
    return;
  }

  panel.innerHTML = '<hr><h2>Pay this invoice</h2><p>Use the secure Stripe payment link below, or scan the QR code to pay this invoice on your phone. Available payment methods are shown by Stripe at checkout.</p><div class="receipt-actions"><a class="button button-primary" data-invoice-payment-link hidden target="_blank" rel="noopener noreferrer">Pay securely with Stripe</a><button type="button" class="button button-secondary" data-refresh-invoice-payment>Refresh payment link</button></div><div class="invoice-payment-qr" data-invoice-payment-qr hidden></div><p class="invoice-payment-status" data-invoice-qr-status aria-live="polite">Creating your secure Stripe payment link…</p><p class="status-note-error" data-invoice-payment-error aria-live="polite"></p>';
  target.append(panel);

  const createLink = async () => {
    const link = panel.querySelector('[data-invoice-payment-link]');
    const refresh = panel.querySelector('[data-refresh-invoice-payment]');
    const error = panel.querySelector('[data-invoice-payment-error]');
    const status = panel.querySelector('[data-invoice-qr-status]');
    error.textContent = '';
    status.textContent = 'Creating your secure Stripe payment link…';
    refresh.disabled = true;
    try {
      const url = await hhtCreateInvoicePaymentLink(order);
      await hhtShowInvoicePaymentLink(panel, url);
    } catch (paymentError) {
      status.textContent = '';
      link.hidden = true;
      error.textContent = paymentError.message || 'The Stripe payment link could not be created. Please try again.';
    } finally {
      refresh.disabled = false;
    }
  };

  panel.querySelector('[data-refresh-invoice-payment]').addEventListener('click', createLink);
  createLink();
}
hhtAttachInvoicePayments();

function hhtCombineInvoices(primaryId) {
  const orders = readOrders();
  const primary = orders.find((item) => item.id === primaryId);
  if (!primary) return;
  if(primary.service==='babysitting') { window.alert('Select this HH Community Care order and the other booking in the dashboard to make an itemized combined invoice.'); return; }
  const existingSourceIds = new Set(primary.combinedInvoice?.sourceOrderIds || []);
  const candidates = orders.filter((item) => {
    if (item.id === primary.id) return true;
    if (item.service==='babysitting') return false;
    if (['Cancelled', 'Rejected'].includes(item.status)) return false;
    if (item.combinedInto && !existingSourceIds.has(item.id)) return false;
    return hhtInvoiceMatchReasons(primary, item).length > 0;
  });
  if (candidates.length < 2) {
    window.alert('No related invoices were found. Matches can use the same contact, last name, drop-off destination, promo code, or posted date.');
    return;
  }

  const dialog = document.createElement('dialog');
  dialog.className = 'order-details-dialog invoice-combine-dialog';
  dialog.innerHTML = `<form method="dialog">
    <div class="order-details-header">
      <div><p class="eyebrow">Combined invoice</p><h2>` + escapePortalText(primary.customerName || primary.id) + `</h2></div>
      <button type="button" class="order-details-close" aria-label="Close">&times;</button>
    </div>
    <p>Select two or more related invoices. Matches are based on a shared contact, last name, drop-off destination, promo code, or posted date. Every selected service stays detailed in the invoice report.</p>
    <div class="form-grid">
      <label class="form-wide">Invoice note (optional)<textarea name="combinedNote" rows="3">` + escapePortalText(primary.combinedInvoice?.note || '') + `</textarea></label>
    </div>
    <div class="combined-invoice-options">
      ` + candidates.map((item) => { const reasons = item.id === primary.id ? ['selected order'] : hhtInvoiceMatchReasons(primary, item); return `<label><input type="checkbox" value="` + escapePortalText(item.id) + `" ` + (item.id === primary.id ? 'checked disabled' : (existingSourceIds.has(item.id) ? 'checked' : '')) + `> <strong>` + escapePortalText(item.id) + `</strong> · ` + escapePortalText(item.customerName || 'Customer') + ` · ` + escapePortalText(item.service === 'package' ? 'Package delivery' : 'Ride') + ` · ` + money(item.total) + `<br><small>Matched by: ` + escapePortalText(reasons.join(', ')) + ` · ` + escapePortalText(hhtInvoiceServiceDays(item)) + `</small></label>`; }).join('') + `
    </div>
    <p class="invoice-calculation">Combined total: <strong data-combined-total></strong></p>
    <p class="status-note-error" aria-live="polite"></p>
    <div class="order-details-actions">
      <button type="button" class="button button-secondary" data-cancel>Cancel</button>
      <button type="submit" class="button button-primary">Save combined invoice</button>
    </div>
  </form>`;
  document.body.append(dialog);

  const form = dialog.querySelector('form');
  const chosen = () => [...form.querySelectorAll('input[type="checkbox"]:checked')]
    .map((box) => orders.find((item) => item.id === box.value))
    .filter(Boolean);
  const refresh = () => {
    form.querySelector('[data-combined-total]').textContent = money(chosen().reduce((sum, item) => sum + Number(item.total || 0), 0));
  };
  form.querySelectorAll('input[type="checkbox"]').forEach((box) => box.addEventListener('change', refresh));
  refresh();

  const close = () => dialog.close();
  dialog.querySelector('.order-details-close').addEventListener('click', close);
  dialog.querySelector('[data-cancel]').addEventListener('click', close);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const selected = chosen();
    const error = form.querySelector('.status-note-error');
    if (selected.length < 2) {
      error.textContent = 'Select at least two invoices.';
      return;
    }

    const createdAt = new Date().toLocaleString();
    const combinedId = primary.combinedInvoice?.id || `HHT-COM-` + Date.now();
    const items = selected.map(hhtInvoiceItem);
    const combinedInvoice = {
      id: combinedId,
      createdAt,
      sourceOrderIds: selected.map((item) => item.id),
      items,
      total: items.reduce((sum, item) => sum + item.total, 0),
      paymentStatus: primary.paymentStatus || 'Awaiting payment',
      note: form.elements.combinedNote.value.trim()
    };
    const relatedIds = new Set([...existingSourceIds, ...selected.map((item) => item.id)]);
    const updates = orders.filter((item) => relatedIds.has(item.id)).map((item) => {
      if (item.id === primary.id) return { ...item, combinedInvoice, invoiceEditedAt: createdAt };
      if (selected.some((selectedItem) => selectedItem.id === item.id)) return { ...item, combinedInto: { id: combinedId, primaryOrderId: primary.id, createdAt } };
      return { ...item, combinedInto: null };
    });

    const save = form.querySelector('[type="submit"]');
    save.disabled = true;
    save.textContent = 'Saving`';
    try {
      const client = await hhtSupabaseReady;
      const results = await Promise.all(updates.map((item) => client.from('orders')
        .update({ status: item.status, total: item.total, payload: item })
        .eq('id', item.id)));
      const failed = results.find((result) => result.error);
      if (failed?.error) throw failed.error;

      const list = readOrders().map((item) => updates.find((updated) => updated.id === item.id) || item);
      saveOrders(list);
      renderAdmin();
      close();
      window.location.href = `receipt.html?id=` + encodeURIComponent(primary.id);
    } catch (saveError) {
      error.textContent = 'The combined invoice could not be saved. Check your connection and admin access.';
      save.disabled = false;
      save.textContent = 'Save combined invoice';
    }
  });
  dialog.addEventListener('close', () => dialog.remove());
  dialog.showModal();
}

