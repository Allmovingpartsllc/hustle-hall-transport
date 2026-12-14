const {verify}=require('node:crypto')
const pub="-----BEGIN PUBLIC KEY-----\nMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE3c/l3k/yQ8cL5YUsN8zyI9wpMPAy\nkI9SZX2zUJqbCHPDJV9R2xgAFKVaQ2j7vu6ndn+fD6vfgFYGYIwIfQ/emA==\n-----END PUBLIC KEY-----\n"
const tag='allmovingparts-merch-v1'
const home='https://allmovingparts.com/shop-and-represent'
const account='acct_1TzKVmAcmEcW2w9I'
const valid=s=>s.metadata?.store===tag && s.status==='complete' && s.payment_status==='paid'
const summary=s=>({id:s.id,status:s.status,payment_status:s.payment_status,metadata:s.metadata,amount_total:s.amount_total,created:s.created,customer_details:{name:s.customer_details?.name,email:s.customer_details?.email}})
let checkedUntil=0
module.exports=async function handler(req,res){
 res.setHeader('Cache-Control','private, no-store')
 const fail=status=>res.status(status).json({error:'Unavailable'})
 const secret=process.env.STRIPE_SECRET_KEY
 if(!/^(sk|rk)_live_/.test(secret))return fail(503)
 const call=async(path,body,idempotency)=>{
   const r=await fetch('https://api.stripe.com/v1/'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+secret,...(idempotency?{'Idempotency-Key':idempotency}:{})},body})
   if(!r.ok)throw Error('Stripe '+r.status)
   return r.json()
 }
 try{
   if(req.method==='GET'){
     if(checkedUntil<Date.now()){
       if((await call('account')).id!==account)return fail(503)
       await call('checkout/sessions?limit=1')
       checkedUntil=Date.now()+60000
     }
     return res.json({ready:true})
   }
   if(req.method!=='POST'||typeof req.body?.payload!=='string')return fail(405)
   const {payload,signature}=req.body
   if(payload.length>120000||typeof signature!=='string'||!verify('sha256',Buffer.from(payload),{key:pub,dsaEncoding:'ieee-p1363'},Buffer.from(signature,'base64')))return fail(403)
   const {time,suffix,body,key}=JSON.parse(payload)
   if(!Number.isSafeInteger(time)||Math.abs(Date.now()-time)>90000)return fail(403)
   if(checkedUntil<Date.now()){
     if((await call('account')).id!==account)return fail(503)
     checkedUntil=Date.now()+60000
   }
   const path='checkout/sessions'
   if(suffix===''&&body){
     const data=new URLSearchParams(body)
     if(!/^allmovingparts-merch-v1-[a-f0-9-]{36}$/.test(key)||data.get('metadata[store]')!==tag||data.get('mode')!=='payment'||data.get('success_url')!==home+'?session_id={CHECKOUT_SESSION_ID}'||data.get('cancel_url')!==home+'?cancel=1')return fail(400)
     const s=await call(path,data,key)
     return res.json({url:s.url})
   }
   if(/^\?status=complete&limit=100(&starting_after=cs_live_[a-zA-Z0-9]+)?$/.test(suffix)&&!body){
     const page=await call(path+suffix)
     return res.json({data:page.data.filter(valid).map(summary),next:page.has_more?page.data.at(-1)?.id:null})
   }
   if(!/^\/cs_live_[a-zA-Z0-9]+$/.test(suffix))return fail(400)
   const s=await call(path+suffix)
   if(!valid(s))return fail(404)
   if(!body)return res.json(summary(s))
   const state=new URLSearchParams(body).get('metadata[fulfillment]')
   if(!['Received','In production','Ready for pickup','Picked up'].includes(state))return fail(400)
   await call(path+suffix,new URLSearchParams({'metadata[fulfillment]':state}))
   return res.json({state})
 }catch(error){return fail(502)}
}
