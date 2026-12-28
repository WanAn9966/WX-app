import type {Database} from './postgres'
import type {Order} from './orders'
import {Problem} from './error'

export type VerifiedEvent = Pick<Order,'buyer'|'product'|'price'|'platform'> &
  {id:string; orderId:string} &
  ({kind:'closed'} | {kind:'paid'|'refunding'|'refund_failed'|'refunded'; transaction:string})

export async function applyEvent(db:Database,event:VerifiedEvent,query=false){
  await db.transaction(async tx=>{
    const order=(await tx.query<Order>('SELECT * FROM orders WHERE id=$1 FOR UPDATE',[event.orderId])).rows[0]
    if(!order || !event.id || order.buyer!==event.buyer || order.product!==event.product ||
        order.platform!==event.platform || order.price!==event.price)
      throw new Problem(409,'订单信息与核实结果不符')
    const key=(query?'query:':'notice:')+event.id
    const data=JSON.stringify(event)
    const previous=await tx.query<{same:boolean}>(
      'SELECT data=$2::jsonb AS same FROM order_events WHERE id=$1',[key,data])
    if(previous.rows.length){
      if(!previous.rows[0].same) throw new Problem(409,'同一事件编号对应不同内容')
      // A fresh query can resolve a later conflict or a second refund attempt.
      if(!query)return
    }else await tx.query('INSERT INTO order_events(id,order_id,data) VALUES ($1,$2,$3)',[key,order.id,data])
    if(event.kind==='closed'){
      if(query && order.state==='closed' && order.needs_review) await tx.query('UPDATE orders SET needs_review=false WHERE id=$1',[order.id])
      if(order.state==='pending'||order.state==='closing')
        await tx.query("UPDATE orders SET state='closed',needs_review=false WHERE id=$1",[order.id])
      return
    }
    if(!event.transaction || (order.trade && order.trade!==event.transaction) ||
       (!order.trade && (await tx.query('SELECT 1 FROM orders WHERE trade=$1',[event.transaction])).rows.length))
      throw new Problem(409,'平台交易号不匹配')
    if(order.state==='refunded') return
    if(order.state==='closed' && event.kind==='paid'){
      const other=await tx.query(
        "SELECT 1 FROM orders WHERE buyer=$1 AND product=$2 AND state NOT IN ('closed','refunded')",
        [order.buyer,order.product])
      if(!query || other.rows.length){
        if(!order.needs_review)await tx.query('UPDATE orders SET needs_review=true WHERE id=$1',[order.id])
        return
      }
    }
    let state:Order['state']=order.state
    if(event.kind==='refunded') state='refunded'
    else if(event.kind==='paid') state=order.state==='refunding'?'refunding':'paid'
    else if(event.kind==='refunding' && (state==='paid'||state==='refunding')) state='refunding'
    else if(event.kind==='refund_failed' && (state==='paid'||state==='refunding')) state='paid'
    else throw new Problem(409,'退款状态需要复查')
    // A payment or another refund attempt cannot resolve an earlier partial refund.
    const keepReview=order.needs_review&&order.trade!==null&&state!=='refunded'
    if(state===order.state&&order.needs_review===keepReview)return
    const firstPayment=order.goods_id!=null&&!order.trade&&state==='paid'
    await tx.query(`UPDATE orders SET state=$2,trade=$3,needs_review=$5,
      file_pending=CASE WHEN $4 THEN true ELSE file_pending END,
      delivery_pending=CASE WHEN $4 THEN true ELSE delivery_pending END WHERE id=$1`,
      [order.id,state,event.transaction,firstPayment,keepReview])
  })
}
