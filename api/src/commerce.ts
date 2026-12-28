import type {catalog,Version} from './catalog'
import type {FastifyInstance} from 'fastify'
import type {Database} from './postgres'
import type {Order,Platform} from './orders'
import {orderBook} from './orders'
import {purchasable,type Release} from './release'
import {Problem} from './error'
import {startReconciliation} from './reconcile'
import type {registerWechat} from './wechat'

type ById={Params:{id:string}}
type Checkout={Body:{product:string;versionId:string;price:number;platform:Platform;orderId?:string}}
export function registerCommerce(app:FastifyInstance,db:Database,release:Release,user:ReturnType<typeof registerWechat>,items:ReturnType<typeof catalog>){
  const book=orderBook(db)
  const gateway=release.gateway
  const inFlight=new Map<string,Promise<'unpaid'|'unknown'|'verified'>>()
  async function find(id:string,buyer:string|null){
    const order=(await db.query<Order>('SELECT * FROM orders WHERE id=$1 AND ($2::text IS NULL OR buyer=$2)',[id,buyer])).rows[0]
    if(!order)throw new Problem(404,'未找到此订单')
    return order
  }
  async function verify(order:Order){
    if(!gateway)throw new Problem(503,'未配置微信查单')
    const event=await gateway.lookup(order)
    if(!event)return 'unknown' as const
    if(event==='unpaid')return 'unpaid' as const
    if(event==='review'){
      await db.query("UPDATE orders SET needs_review=true WHERE id=$1 AND NOT needs_review AND state IN ('pending','closing','paid','refunding')",[order.id])
      if(order.trade&&order.file_pending&&(order.state==='paid'||order.state==='refunding'))await items.verifyOrderFile(order)
      return 'unknown' as const
    }
    if(event.orderId!==order.id)throw new Problem(409,'查单结果与订单不符')
    await book.applyQuery(event)
    if(event.kind==='paid'||event.kind==='refund_failed'||(event.kind==='refunding'&&order.state==='refunding')){
      const updated=await find(order.id,order.buyer)
      const notify=event.kind==='paid'&&updated.state==='paid'&&updated.delivery_pending
      if(notify||(updated.file_pending&&(updated.state==='paid'||updated.state==='refunding')))
        await items.verifyOrderFile(updated)
      if(notify&&gateway.delivered&&await book.canRead(updated.buyer,updated.version_id)){
        try{
          await gateway.delivered(updated)
        }catch{
          throw new Problem(503,'已记录付款，微信发货确认待重试')
        }
        await db.query('UPDATE orders SET delivery_pending=false WHERE id=$1 AND delivery_pending IS TRUE',[order.id])
      }
    }
    return 'verified' as const
  }
  function sync(order:Order|{id:string}){
    const pending=inFlight.get(order.id)
    if(pending)return pending
    const task=('state' in order?verify(order):find(order.id,null).then(verify))
      .finally(()=>inFlight.delete(order.id))
    inFlight.set(order.id,task)
    return task
  }
  async function check(id:string,buyer:string|null){
    await sync(await find(id,buyer))
    return {ok:true}
  }
  app.post<ById>('/owner/orders/:id/sync',req=>check(req.params.id,null))
  app.post<ById>('/me/orders/:id/sync',req=>check(req.params.id,user(req).buyer))
  app.post<ById>('/me/orders/:id/cancel',async req=>{
    const {buyer}=user(req)
    if(!gateway)throw new Problem(503,'未配置微信查单')
    const order=await find(req.params.id,buyer)
    if(!['pending','closing'].includes(order.state))throw new Problem(409,'订单无法取消')
    const result=await sync(order)
    if(result==='unknown')throw new Problem(409,'订单状态未确认，请稍后查单')
    if(result==='unpaid')await book.requestClose(order.id,buyer)
    return {ok:true}
  })
  app.post<Checkout>('/me/orders',async req=>{
    const {buyer,sessionKey}=user(req)
    const input=req.body
    if(!gateway||!release.sales)throw new Problem(403,'暂未开放购买')
    if(typeof input?.product!=='string'||typeof input.versionId!=='string'||!Number.isSafeInteger(input.price))
      throw new Problem(400,'请选择商品版本和价格')
    const {product,versionId,price,platform,orderId}=input
    if(orderId!==undefined){
      if(typeof orderId!=='string')throw new Problem(400,'订单编号无效')
      const previous=await find(orderId,buyer)
      if(previous.product!==product||previous.state!=='pending'||previous.platform!==platform||
        previous.version_id!==versionId||previous.price!==price||await sync(previous)!=='unpaid')
        throw new Problem(409,'请核实已有订单，暂不能继续支付')
    }
    const candidate=(await db.query<Version>(
      "SELECT * FROM versions WHERE product=$1 AND id=$2 AND state='preview' AND published IS TRUE",[product,versionId])).rows[0]
    if(!candidate||(!orderId&&candidate.meta.priceFen!==price))throw new Problem(409,'商品版本或价格已变化，请刷新订单')
    if(!purchasable(release,product,versionId,candidate.meta.kind,candidate.meta.priceFen,platform)||
      (gateway.supports&&!gateway.supports(product,platform,price)))
      throw new Problem(403,'该商品在当前终端未开放购买')
    // Storage recovery must not hold the database lock. Recheck the sale when creating the order.
    await items.verifySale(candidate.file)
    const order=await book.checkout(buyer,product,platform,(version,existing)=>{
      if(!version.published||version.id!==versionId||version.meta.priceFen!==candidate.meta.priceFen||
        existing?.id!==orderId||(existing&&existing.version_id!==versionId)||price!==(existing?.price??version.meta.priceFen))
        throw new Problem(409,'商品版本或价格已变化，请刷新订单')
      return gateway.goodsId(product)
    })
    return {id:order.id,payment:await gateway.sign(order,sessionKey)}
  })
  if(gateway){
    const stop=startReconciliation(async recent=>{
      const filter=recent?
        "state IN ('pending','closing') AND created_at>now()-interval '2 minutes'":
        "needs_review OR state IN ('pending','closing','paid','refunding')"
      return (await db.query<{id:string}>('SELECT id FROM orders WHERE '+filter+' ORDER BY created_at DESC')).rows
    },async order=>{await sync(order)},()=>app.log.warn('订单核实失败，将自动重试'))
    app.addHook('onClose',async()=>{stop();await Promise.allSettled(inFlight.values())})
  }
}
