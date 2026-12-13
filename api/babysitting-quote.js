'use strict';
const {randomUUID,createHash}=require('node:crypto');
const source='https://ucopmutxwsrgnudsyuhz.supabase.co';
const apikey='sb_publishable_u4DgPycwqc7FCTjB6_0UYg_1Q5dcNaw';

async function getAdmin(req, fetcher=fetch) {
  const authorization=req.headers.authorization;
  if(typeof authorization!=='string'||!/^Bearer [A-Za-z0-9._-]{16,4096}$/.test(authorization)) return {status:401};
  const headers={apikey,authorization};
  const init={headers,signal:AbortSignal.timeout(4500),redirect:'error'};
  const userResponse=await fetcher(source+'/auth/v1/user',init);
  if(userResponse.status===401||userResponse.status===403) return {status:401};
  if(!userResponse.ok) throw new Error('Login unavailable');
  const user=await userResponse.json();
  if(!/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(user.id)) return {status:401};
  const profileResponse=await fetcher(source+'/rest/v1/profiles?select=role&id=eq.'+user.id,init);
  if(profileResponse.status===401||profileResponse.status===403) return {status:403};
  if(!profileResponse.ok) throw new Error('Role check unavailable');
  const rows=await profileResponse.json();
  return Array.isArray(rows)&&rows.length===1&&rows[0].role==='admin'?{status:200,userId:user.id}:{status:403};
}

const RATE=1500;
const COMMUNITY_RATE=1300;
const minute=v=>typeof v==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(v)?Number(v.slice(0,2))*60+Number(v.slice(3)):-1;
function getQuote(body) {
  if(!body||typeof body!=='object'||typeof body.billTo!=='string') throw new Error('Enter a name for the parent or payer.');
  const billTo=body.billTo.trim();
  if(!billTo||billTo.length>100||/[\r\n]/.test(billTo)) throw new Error('Enter a payer name of up to 100 characters.');
  if(!Array.isArray(body.sessions)||body.sessions.length<1||body.sessions.length>31) throw new Error('Add between 1 and 31 sessions.');
  if(body.communityCare!==undefined && typeof body.communityCare!=='boolean') throw new Error('Invalid Community Care selection.');
  const communityCare=body.communityCare===true;
  const dateCount=new Set(body.sessions.map(s=>s?.date)).size;
  const rate=communityCare&&dateCount<2?COMMUNITY_RATE:RATE;
  const rows=body.sessions.map(session=>{
    if(!session||typeof session.date!=='string'||!/^20\d{2}-\d{2}-\d{2}$/.test(session.date)) throw new Error('Choose a valid date for each session.');
    const date=new Date(session.date+'T00:00:00Z');
    if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==session.date) throw new Error('Choose a valid date for each session.');
    const start=minute(session.start), end=minute(session.end);
    if(start<0||end<=start) throw new Error('Each session must end after it starts on the same date.');
    return {date:session.date,start:session.start,end:session.end,minutes:end-start,amountCents:Math.round((end-start)*rate/60)};
  }).sort((a,b)=>(a.date+' '+a.start).localeCompare(b.date+' '+b.start));
  for(let i=1;i<rows.length;i++) if(rows[i-1].date===rows[i].date&&rows[i-1].end>rows[i].start) throw new Error('Sessions on the same date can’t overlap.');
  const count=new Set(rows.map(s=>s.date)).size;
  const subtotalCents=rows.reduce((sum,s)=>sum+s.amountCents,0);
  const discountCents=count>=2?Math.round(subtotalCents/5):0;
  return {quoteId:'HHT-SIT-'+randomUUID().slice(0,8).toUpperCase(),billTo,rows,rateCents:rate,communityCare,pricingType:count>=2?'multi-date':communityCare?'community-care':'standard',dateCount:count,subtotalCents,discountCents,totalCents:subtotalCents-discountCents};
}

async function checkAdmin(req, fetcher=fetch) { return (await getAdmin(req,fetcher)).status; }

async function saveBookings(quote,userId,requestId,fetcher=fetch,key=process.env.SUPABASE_SERVICE_ROLE_KEY) {
  if(!key) throw new Error('Booking storage is not configured.');
  const fingerprint=createHash('sha256').update(JSON.stringify([userId,requestId,quote.billTo,quote.rows,quote.pricingType])).digest('hex').slice(0,24);
  const first=quote.rows[0];
  const order={
    id:'HHT-SIT-'+fingerprint,service:'babysitting',status:'Accepted',customerName:quote.billTo,
    date:first.date,time:first.start,endTime:first.end,
    minutes:quote.rows.reduce((sum,row)=>sum+row.minutes,0),
    sessions:quote.rows.map(row=>({...row,amount:row.amountCents/100})),
    communityCare:quote.communityCare,pricingType:quote.pricingType,bookingRate:quote.rateCents/100,
    bookingSubtotal:quote.subtotalCents/100,bookingDiscount:quote.discountCents/100,
    total:quote.totalCents/100,createdAt:new Date().toISOString(),paymentStatus:'Not paid',accountId:userId
  };
  const write=service=>fetcher(source+'/rest/v1/orders?on_conflict=id',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),
    headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',Prefer:'resolution=ignore-duplicates,return=minimal'},
    body:JSON.stringify([{id:order.id,user_id:userId,service,status:order.status,total:order.total,payload:order}])
  });
  let response=await write('babysitting');
  if(!response.ok) {
    const problem=await response.json().catch(()=>({}));
    // Older schemas only accept ride/package in the storage discriminator.
    // Consumers still read the explicit babysitting service from the order payload.
    const detail=String(problem.message||'');
    if((problem.code==='23514' && /orders_service_check|check constraint "[^"]*service[^"]*"/i.test(detail)) ||
       (problem.code==='22P02' && /invalid input value for enum .*babysitting/i.test(detail))) {
      response=await write('ride');
    } else {
      throw new Error('Booking storage rejected the save ('+String(problem.code||response.status)+').');
    }
  }
  if(!response.ok) throw new Error('Booking storage rejected the save ('+response.status+').');
  return order;
}

async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='GET'&&req.method!=='POST'){res.setHeader('Allow','GET, POST');return res.status(405).json({error:'Method not allowed.'});}
  let access;
  try{access=await getAdmin(req);}catch{return res.status(503).json({error:'Could not verify admin access. Try again.'});}
  if(access.status!==200) return res.status(access.status).json({error:access.status===401?'Sign in again to continue.':'Only administrators can create HH Community Care quotes.'});
  if(req.method==='GET')return res.status(200).json({allowed:true});
  let quote;
  try{quote=getQuote(req.body);}catch(err){return res.status(400).json({error:err.message});}
  if(req.body.action!=='save_bookings') return res.status(200).json(quote);
  const requestId=req.body.requestId;
  if(typeof requestId!=='string'||!(/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i).test(requestId))
    return res.status(400).json({error:'Open the booking form again before saving.'});
  try{return res.status(200).json({order:await saveBookings(quote,access.userId,requestId)});}
  catch(err){console.error('Babysitting booking save:',err.message);return res.status(503).json({error:'The booking could not be confirmed. Please retry Save booking without changing the form.'});}
}
module.exports=handler;
module.exports.getQuote=getQuote;
module.exports.checkAdmin=checkAdmin;
module.exports.saveBookings=saveBookings;
