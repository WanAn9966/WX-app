import type {catalog} from './catalog'
import {downloads} from './downloads'
import type {FastifyInstance,FastifyRequest} from 'fastify'
import type {Database} from './postgres'
import {registerCommerce} from './commerce'
import {registerWechat} from './wechat'
import type {Release} from './release'
import type {Order,Platform} from './orders'
import type {VerifiedEvent} from './events'
import {Problem} from './error'

export type Identify=(request:FastifyRequest)=>Promise<string|undefined>
export {allowed} from './release'
export type OrderRow={
  id:string;product:string;versionId:string;contact:string;reason:string|null;title:string;filename:string;version:string;price:number;license:string;platform:Platform
  created:string;state:Order['state'];readable:boolean
  deliveryPending:boolean
  events:{kind:VerifiedEvent['kind'];at:string}[]
  downloads:{state:'sending'|'interrupted'|'finished';at:string}[]
}
export function registerOrders(app:FastifyInstance,db:Database,items:ReturnType<typeof catalog>,identify?:Identify,release?:Release){
  const user=release?registerWechat(app,release.exchange):undefined
  async function list(buyer:string|null){
    return (await db.query<OrderRow>(`
      SELECT o.id,o.product,o.version_id AS "versionId",v.meta->>'contact' AS contact,
        CASE WHEN v.state='blocked' THEN v.reason
             WHEN o.file_pending AND o.state IN ('paid','refunding') THEN '原件待核实，请联系店主'
             WHEN o.needs_review AND o.state IN ('paid','refunding') THEN '退款金额待核实，请核对微信账单' END AS reason,
        v.file->>'filename' AS filename,v.meta->>'title' AS title,v.meta->>'version' AS version,
        (o.state='paid' AND o.delivery_pending IS TRUE) AS "deliveryPending",
        o.price,o.license,o.platform,o.created_at AS created,
        CASE WHEN o.needs_review THEN 'review'
             WHEN o.state IN ('paid','refunding') AND (v.state='blocked' OR o.file_pending) THEN 'support'
             ELSE o.state END AS state,
        o.state IN ('paid','refunding') AND o.file_pending IS NOT TRUE AND v.state IN ('preview','offline') AS readable,
        ARRAY(SELECT json_build_object('kind',e.data->>'kind','at',e.recorded_at)
          FROM order_events e WHERE e.order_id=o.id ORDER BY e.recorded_at DESC) AS events,
        ARRAY(SELECT json_build_object('state',d.state,'at',d.requested)
          FROM downloads d WHERE d.order_id=o.id AND d.requested IS NOT NULL ORDER BY d.requested DESC) AS downloads
      FROM orders o JOIN versions v ON o.version_id=v.id
      WHERE $1::text IS NULL OR o.buyer=$1 ORDER BY o.created_at DESC,o.id DESC`,[buyer])).rows
  }
  app.get('/owner/orders',()=>list(null))
  const sessions=downloads(db,Date.now,release?'public':'local')
  async function authenticated(req:FastifyRequest){
    if(user)return user(req).buyer
    const buyer=await identify?.(req)
    if(!buyer)throw new Problem(403,'请先通过微信验证身份')
    return buyer
  }
  app.get('/me/orders',async req=>list(await authenticated(req)))
  app.post<{Params:{id:string};Body:{order:string;code:string}}>('/me/downloads/:id/confirm',async req=>{
    const buyer=await authenticated(req)
    if(typeof req.body?.order!=='string' || typeof req.body.code!=='string' || !/^\d{4}$/.test(req.body.code))
      throw new Problem(403,'请核对订单和四位码')
    return sessions.confirm(req.params.id,req.body.code,req.body.order,buyer)
  })
  if(release&&user)registerCommerce(app,db,release,user,items)
  else app.post('/me/orders',()=>{throw new Problem(403,'暂未开放购买')})
}
