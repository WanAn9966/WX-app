import type {PGlite} from '@electric-sql/pglite'
import type {Order} from './orders'
import {Problem} from './error'

export type VerifiedEvent = Pick<Order,'buyer'|'product'|'price'|'platform'> &
  {id:string; orderId:string} &
  ({kind:'closed'} | {kind:'paid'|'refunding'|'refund_failed'|'refunded'; transaction:string})

export async function applyEvent(db:PGlite,event:VerifiedEvent){
  await db.transaction(async tx=>{
    const order=(await tx.query<Order>('SELECT * FROM orders WHERE id=$1 FOR UPDATE',[event.orderId])).rows[0]
    if(!order || !event.id || order.buyer!==event.buyer || order.product!==event.product ||
        order.platform!==event.platform || order.price!==event.price)
      throw new Problem(409,'订单信息与核实结果不符')
    const data=JSON.stringify(event)
    const previous=await tx.query<{same:boolean}>(
      'SELECT data=$2::jsonb AS same FROM order_events WHERE id=$1',[event.id,data])
    if(previous.rows.length){
      if(!previous.rows[0].same) throw new Problem(409,'同一事件编号对应不同内容')
      return
    }
    await tx.query('INSERT INTO order_events(id,order_id,data) VALUES ($1,$2,$3)',[event.id,order.id,data])
    if(event.kind==='closed'){
      if(order.state==='pending'||order.state==='closing')
        await tx.query("UPDATE orders SET state='closed' WHERE id=$1",[order.id])
      return
    }
    if(!event.transaction || (order.trade && order.trade!==event.transaction))
      throw new Problem(409,'平台交易号不匹配')
    if(order.state==='refunded') return
    let state:Order['state']=order.state
    if(event.kind==='refunded') state='refunded'
    else if(event.kind==='paid' && state!=='refunding') state='paid'
    else if(event.kind==='refunding' && state==='paid') state='refunding'
    else if(event.kind==='refund_failed' && state==='refunding') state='paid'
    else if(event.kind!=='paid') throw new Problem(409,'退款状态需要复查')
    await tx.query('UPDATE orders SET state=$2,trade=$3 WHERE id=$1',[order.id,state,event.transaction])
  })
}
