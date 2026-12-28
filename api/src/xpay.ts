import {createHmac} from 'node:crypto'
import type {Order,Platform} from './orders'
import type {VerifiedEvent} from './events'
import {Problem} from './error'

export type PaymentGateway={
  goodsId(product:string):string
  supports?(product:string,platform:Platform,price:number):boolean
  sign(order:Order,sessionKey:string):Promise<Record<string,unknown>>
  lookup(order:Order):Promise<VerifiedEvent|'unpaid'|'review'|null>
  delivered?(order:Order):Promise<void>
}

const hmac=(key:string,data:string)=>createHmac('sha256',key).update(data).digest('hex')
const invalid=()=>new Problem(502,'微信查单未能核实，请稍后重试')
const text=(v:unknown):v is string=>typeof v==='string'&&v.trim().length>0
function tradeNumber(order:Order){
  const id=order.id.replaceAll('-','')
  if(!/^[a-f0-9]{32}$/.test(id))throw new Problem(409,'订单编号不支持虚拟支付')
  return id
}

export function configuredXpay(config:NodeJS.ProcessEnv):PaymentGateway|undefined{
  const {STUDY_WECHAT_APP_ID:appid,STUDY_WECHAT_SECRET:secret,STUDY_XPAY_OFFER_ID:offerId,
    STUDY_XPAY_APP_KEY:key,STUDY_XPAY_ENV:mode,STUDY_XPAY_PRODUCTS:source}=config
  if([offerId,key,mode,source].every(v=>v===undefined))return
  if(!text(appid)||!text(secret)||!text(offerId)||!text(key)||!text(source)||(mode!=='1'&&mode!=='0'))
    throw new Error('虚拟支付配置不完整或环境错误')
  const products=JSON.parse(source)
  if(!products||typeof products!=='object'||Array.isArray(products)||
    !Object.keys(products).length||Object.values(products).some(v=>!text(v)))throw new Error('道具映射错误')
  const env=Number(mode)
  const pending=new Map<string,string>()
  let cached:{value:string;expires:number}|undefined
  async function request(path:string,body:string){
    const res=await fetch('https://api.weixin.qq.com'+path,{
      method:'POST',body,headers:{'Content-Type':'application/json'},redirect:'error',signal:AbortSignal.timeout(6000)
    })
    if(!res.ok)throw invalid()
    const payload=await res.text()
    if(!payload&&path.startsWith('/xpay/notify_provide_goods?'))return {errcode:0}
    let data
    try{data=JSON.parse(payload)}catch{throw invalid()}
    if([40001,40014,42001].includes(data?.errcode))cached=undefined
    if(!data||typeof data!=='object'||Array.isArray(data)||(data.errcode!==undefined&&data.errcode!==0))throw invalid()
    return data
  }
  async function token(){
    if(cached&&cached.expires>Date.now())return cached.value
    const result=await request('/cgi-bin/stable_token',JSON.stringify({grant_type:'client_credential',appid,secret}))
    if(!text(result.access_token)||!Number.isSafeInteger(result.expires_in)||result.expires_in<=0)throw invalid()
    cached={value:result.access_token,expires:Date.now()+(result.expires_in-60)*1000}
    return cached.value
  }

  function supports(product:string,platform:Platform,price:number){
    return Object.hasOwn(products,product)&&Number.isSafeInteger(price)&&price>0&&
      (platform==='android'||(platform==='ios'&&env===0&&price>=100))
  }

  return {
    supports,
    goodsId:product=>products[product],
    async sign(order,sessionKey){
      if(!text(order.goods_id)||!text(sessionKey)||order.state!=='pending'||order.trade||!supports(order.product,order.platform,order.price))
        throw new Problem(403,'本次订单不支持虚拟支付')
      const signData=JSON.stringify({offerId,buyQuantity:1,env,currencyType:'CNY',productId:order.goods_id,
        goodsPrice:order.price,outTradeNo:tradeNumber(order),attach:order.version_id})
      return {mode:'short_series_goods',signData,paySig:hmac(key,'requestVirtualPayment&'+signData),signature:hmac(sessionKey,signData)}
    },
    async lookup(order){
      const order_id=tradeNumber(order)
      const uri='/xpay/query_order'
      const body=JSON.stringify({openid:order.buyer,env,order_id})
      const query=new URLSearchParams({access_token:await token(),pay_sig:hmac(key,uri+'&'+body)})
      const result=await request(uri+'?'+query,body)
      const row=result.order
      if(result.errcode!==0||!row||row.order_id!==order_id||row.env_type!==env+1||
        row.order_type!==(order.platform==='ios'?7:0)||row.order_fee!==order.price||!Number.isInteger(row.status)||
        (row.openid!==undefined&&row.openid!==order.buyer)||(row.product_id!==undefined&&row.product_id!==order.goods_id)||
        (row.quantity!==undefined&&row.quantity!==1)||(row.real_price!==undefined&&row.real_price!==order.price))throw invalid()
      const event={id:['xpay',order_id,row.status,row.update_time].join(':'),
        orderId:order.id,buyer:order.buyer,product:order.product,price:row.order_fee,platform:order.platform}
      pending.delete(order.id)
      if(row.status===1||row.status===6){
        if(row.paid_fee!==0||order.trade)throw invalid()
        return row.status===1?'unpaid':{...event,kind:'closed'}
      }
      if(![2,4,5,7,8].includes(row.status))return null
      const transaction=row.wx_order_id
      if(!text(transaction)||(order.trade&&order.trade!==transaction)||row.paid_fee!==order.price)throw invalid()
      if(row.status===8)return row.left_fee===0?{...event,kind:'refunded',transaction}:'review'
      if(!order.trade&&(row.status===5||row.status===7))return 'review'
      if(row.status===5)return order.state==='paid'||(order.state==='refunding'&&order.file_pending)
        ?{...event,kind:'refunding',transaction}:null
      if(row.status===7)return order.state==='refunding'||(order.state==='paid'&&order.file_pending)
        ?{...event,kind:'refund_failed',transaction}:null
      if(row.left_fee!==order.price)throw invalid()
      if(row.status===2&&order.delivery_pending!==false)pending.set(order.id,transaction)
      return {...event,kind:'paid',transaction}
    },
    async delivered(order){
      if(order.state!=='paid'||!order.trade||pending.get(order.id)!==order.trade)return
      const result=await request('/xpay/notify_provide_goods?access_token='+encodeURIComponent(await token()),
        JSON.stringify({order_id:tradeNumber(order),env}))
      if(result.errcode!==0)throw invalid()
      pending.delete(order.id)
    }
  }
}
