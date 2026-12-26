import type {Database} from './postgres'
import type {Platform} from './orders'
import type {Version} from './catalog'
import {configuredXpay,type PaymentGateway} from './xpay'
import {codeExchange,publicOrigin,type Exchange} from './wechat'

type Kind=Version['meta']['kind']
type Approval={versionId:string;kind:Kind;priceFen:number;platforms:Platform[];reference:string}
export interface Release{
  origin:string
  appid:string
  exchange:Exchange
  mode?:string
  gateway?:PaymentGateway
  approvals:Approval[]
  sales:boolean
}
export function configuredRelease(env:NodeJS.ProcessEnv):Release|undefined{
  const {STUDY_PUBLIC_ORIGIN:origin,STUDY_WECHAT_APP_ID:appid,STUDY_WECHAT_SECRET:secret,
    STUDY_RELEASES:records,STUDY_ENABLE_SALES:enable,STUDY_XPAY_ENV:mode}=env
  const gateway=configuredXpay(env)
  if(!gateway&&[origin,appid,secret,records,enable].every(x=>x===undefined))return
  if(!origin||!appid||!/^wx[0-9a-f]{16}$/.test(appid)||!secret?.trim())throw new Error('缺少公开网址或微信登录配置')
  const approvals:Approval[]=records===undefined?[]:JSON.parse(records)
  if(!Array.isArray(approvals)||approvals.some(r=>
    !r||typeof r.reference!=='string'||!r.reference.trim()||typeof r.versionId!=='string'||!r.versionId||
    !['project','interview','other'].includes(r.kind)||!Number.isSafeInteger(r.priceFen)||r.priceFen<1||
    !Array.isArray(r.platforms)||r.platforms.some((p:string)=>!['android','ios'].includes(p)))||
    new Set(approvals.map(r=>r.versionId)).size!==approvals.length)throw new Error('商品审批记录格式错误或版本重复')
  if(enable!==undefined&&!['true','false'].includes(enable))throw new Error('STUDY_ENABLE_SALES 必须为 true 或 false')
  const sales=enable==='true'
  if(sales&&(!gateway||!approvals.some(r=>r.platforms.length)))throw new Error('缺少支付配置或终端批准记录')
  return {origin:publicOrigin(origin),appid,exchange:codeExchange(appid,secret),approvals,gateway,mode,sales}
}

export function allowed(kind:Kind,platform:Platform,approval?:Approval){
  return approval?.kind===kind&&approval.platforms.includes(platform)
}
export function approvalFor(release:Release|undefined,versionId:string,kind:Kind,price:number){
  return release?.approvals.find(a=>a.versionId===versionId&&a.kind===kind&&a.priceFen===price)
}
export function purchasable(release:Release|undefined,product:string,versionId:string,kind:Kind,price:number,platform:unknown){
  if(!release?.sales||!release.gateway||(platform!=='android'&&platform!=='ios'))return false
  return allowed(kind,platform,approvalFor(release,versionId,kind,price))&&
    (!release.gateway.supports||release.gateway.supports(product,platform,price))
}

export async function bindRelease(db:Database,release:Release){
  await db.transaction(async tx=>{
    const current=(await tx.query<{appid:string;mode:string|null}>('SELECT * FROM shop_binding')).rows[0]
    if(!current){
      if((await tx.query('SELECT 1 FROM orders LIMIT 1')).rows.length)
        throw new Error('存在未绑定微信身份的订单，请隔离演示数据')
      await tx.query('INSERT INTO shop_binding(id,appid,mode) VALUES (1,$1,$2)',[release.appid,release.mode??null])
    }else{
      if(current.appid!==release.appid||(release.mode&&current.mode&&release.mode!==current.mode))
        throw new Error('资料库已绑定其他小程序或支付环境')
      if(!current.mode&&release.mode)await tx.query('UPDATE shop_binding SET mode=$1',[release.mode])
    }
  })
}
