import type {Database} from './postgres'
import { randomUUID } from 'node:crypto'
import type {Version} from './catalog'
import { Problem } from './error'
import { applyEvent, type VerifiedEvent } from './events'

export type Platform = 'android' | 'ios'
export interface Order {
  id:string
  buyer:string
  product:string
  platform:Platform
  price:number
  license:string
  version_id:string
  state:'review'|'support'|'pending'|'closing'|'closed'|'paid'|'refunding'|'refunded'
  trade:string|null
  goods_id?:string|null
  file_pending?:boolean|null
  delivery_pending?:boolean|null
  needs_review?:boolean
}

// Internal only. Buyer identity and channel evidence must never come from a form.
export function orderBook(db:Database) {
  async function checkout(buyer:string, product:string, platform:Platform,check?:(version:Version,existing?:Order)=>string) {
    return db.transaction(async tx=>{
      const current=(await tx.query<Version>(
        "SELECT * FROM versions WHERE product=$1 AND state='preview' FOR UPDATE",[product])).rows[0]
      if(!current) throw new Problem(409,'该资料已下架')
      const existing=(await tx.query<Order>(
        "SELECT * FROM orders WHERE buyer=$1 AND product=$2 AND (needs_review OR state NOT IN ('closed','refunded')) ORDER BY needs_review DESC",
        [buyer,product])).rows[0]
      const goodsId=check?.(current,existing)
      if(existing){
        if(!existing.needs_review && existing.state==='pending' && existing.platform===platform) return existing
        throw new Problem(409,existing.trade?'已购买该资料':'请先确认旧订单已关闭')
      }
      return (await tx.query<Order>(
        `INSERT INTO orders(id,buyer,product,version_id,price,license,platform,state,goods_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'pending',$8) RETURNING *`,
        [randomUUID(),buyer,product,current.id,current.meta.priceFen,current.meta.license,platform,goodsId??null])).rows[0]
    })
  }
  async function requestClose(id:string,buyer:string){
    const result=await db.query(
      "UPDATE orders SET state='closing' WHERE id=$1 AND buyer=$2 AND state IN ('pending','closing') RETURNING id",
      [id,buyer])
    if(!result.rows.length) throw new Problem(409,'订单无法取消')
  }
  async function canRead(buyer:string,versionId:string){
    return (await db.query(
      `SELECT 1 FROM orders o JOIN versions v ON v.id=o.version_id
       WHERE o.buyer=$1 AND v.id=$2 AND o.state IN ('paid','refunding') AND o.file_pending IS NOT TRUE
       AND v.state IN ('preview','offline')`,[buyer,versionId])).rows.length>0
  }
  async function unsettled(){
    return (await db.query<Order>(
      `SELECT o.id,o.buyer,o.product,o.platform,o.price,o.license,o.version_id,o.trade,
         CASE WHEN o.needs_review THEN 'review'
              WHEN o.state='paid' AND v.state='blocked' THEN 'support'
              ELSE o.state END AS state
       FROM orders o JOIN versions v ON v.id=o.version_id
       WHERE o.needs_review OR o.state IN ('pending','closing','refunding')
          OR (o.state='paid' AND v.state='blocked') ORDER BY o.created_at`)).rows
  }
  return {checkout,requestClose,canRead,unsettled,applyVerified:(event:VerifiedEvent)=>applyEvent(db,event),
    applyQuery:(event:VerifiedEvent)=>applyEvent(db,event,true)}
}
