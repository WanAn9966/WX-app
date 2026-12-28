import { PGlite } from '@electric-sql/pglite'
import Fastify from 'fastify'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { catalog } from '../api/src/catalog'
import { registerOrders } from '../api/src/channel'
import { registerCommerce } from '../api/src/commerce'
import { orderBook, type Order } from '../api/src/orders'
import { startReconciliation } from '../api/src/reconcile'
import type { PaymentGateway } from '../api/src/xpay'

const db = new PGlite()
const book = orderBook(db)
const buy = () => book.checkout('alice','book','android')
function event(order:Order) {
  return { orderId:order.id, buyer:'alice', product:'book', platform:'android' as const,
    price:order.price, transaction:'tx-'+order.id, id:'paid-'+order.id, kind:'paid' as const }
}

beforeAll(async()=>{
  for (const name of ['001_catalog','002_orders','003_sessions','004_release']) {
    await db.exec(await readFile('api/db/'+name+'.sql','utf8'))
  }
},30000)
beforeEach(async()=>{
  await db.exec(`TRUNCATE versions,orders,order_events,downloads;
    INSERT INTO versions(id,product,meta,state) VALUES
    ('v1','book','{"priceFen":990,"license":"学习使用","version":"1.0"}','preview')`)
})
afterAll(()=>db.close())

it('并发只建一单，换端需先关单，改价不改旧单',async()=>{
  const orders=await Promise.all([buy(),buy(),buy()])
  expect(new Set(orders.map(o=>o.id)).size).toBe(1)
  await db.exec(`UPDATE versions SET meta='{"priceFen":1990,"license":"新版","version":"1.0"}'`)
  expect(await buy()).toMatchObject({price:990,license:'学习使用'})
  await expect(book.checkout('alice','book','ios')).rejects.toThrow()
  await book.requestClose(orders[0].id,'alice')
  await expect(buy()).rejects.toThrow()
  await book.applyVerified({kind:'closed',orderId:orders[0].id,id:'close1',buyer:'alice',product:'book',platform:'android',price:990})
  expect(await book.checkout('alice','book','ios')).toMatchObject({price:1990})
})

it('金额、买家、商品、渠道不符均不授权，合法通知可重试，不能重复购买',async()=>{
  const e=event(await buy())
  for(const patch of [{price:1},{buyer:'bob'},{product:'other'},{platform:'ios' as const}]){
    await expect(book.applyVerified({...e,...patch})).rejects.toThrow()
    expect(await book.canRead('alice','v1')).toBe(false)
  }
  await Promise.all([book.applyVerified(e),book.applyVerified(e)])
  expect(await book.canRead('alice','v1')).toBe(true)
  expect(await book.canRead('bob','v1')).toBe(false)
  expect((await db.query('SELECT * FROM order_events')).rows).toHaveLength(1)
  await expect(buy()).rejects.toThrow()
})

it('下架请求关单，先支付仍交付购买版本，停发立即阻断',async()=>{
  const e=event(await buy())
  await db.exec("UPDATE versions SET state='offline'")
  expect((await book.unsettled())[0].state).toBe('closing')
  await book.applyVerified(e)
  expect(await book.canRead('alice','v1')).toBe(true)
  await db.exec("UPDATE versions SET state='blocked'")
  expect(await book.canRead('alice','v1')).toBe(false)
})

it('退款处理中与失败时保留权限，退款成功后旧通知不可恢复，重购独立',async()=>{
  const e=event(await buy())
  await book.applyVerified(e)
  for(const kind of ['refunding','refund_failed','refunded'] as const){
    await book.applyVerified({...e,id:kind,kind})
    expect(await book.canRead('alice','v1')).toBe(kind!=='refunded')
  }
  await book.applyVerified({...e,id:'late'})
  expect(await book.canRead('alice','v1')).toBe(false)
  const next=event(await buy())
  await expect(book.applyVerified({...next,transaction:e.transaction})).rejects.toMatchObject({statusCode:409})
  await book.applyVerified(next)
  await book.applyVerified({...e,kind:'refunded',id:'repeat-refund'})
  expect(await book.canRead('alice','v1')).toBe(true)
})

it.each(['paid','refunding'])('%s 订单部分退款需复核，旧结果不清除提醒，全退后不得重开复核',async state=>{
  const paid=event(await buy())
  const refunding={...paid,kind:'refunding' as const,id:'refund'}
  await book.applyQuery(paid)
  if(state==='refunding')await book.applyQuery(refunding)
  const lookup=vi.fn<PaymentGateway['lookup']>()
  const app=Fastify()
  const dir=await mkdtemp(join(tmpdir(),'study-review-'))
  registerOrders(app,db,catalog(db,dir),undefined,{
    appid:'test',origin:'https://shop.example.com',approvals:[],sales:false,
    exchange:async()=>({buyer:'alice',sessionKey:'test'}),gateway:{lookup,goodsId:()=>'unused',sign:async()=>({})}
  })
  async function sync(result:Awaited<ReturnType<PaymentGateway['lookup']>>,status=200){
    lookup.mockResolvedValueOnce(result)
    const res=await app.inject({method:'POST',url:'/owner/orders/'+paid.orderId+'/sync'})
    expect(res.statusCode).toBe(status)
    return (await app.inject('/owner/orders')).json()
  }
  try{
    const zip=zipSync({'sample.txt':Buffer.from('demo')})
    const sha256=createHash('sha256').update(zip).digest('hex')
    await db.query("UPDATE versions SET file=$1 WHERE id='v1'",[{filename:'demo.zip',bytes:zip.length,sha256}])
    const review=[{id:paid.orderId,state:'review',reason:expect.stringContaining('退款'),readable:true}]
    expect(await sync('review')).toMatchObject(review)
    await db.query('UPDATE orders SET file_pending=true WHERE id=$1',[paid.orderId])
    expect(await sync('review',503)).toMatchObject([{state:'review',readable:false,reason:expect.stringContaining('原件')}])
    await writeFile(join(dir,sha256),zip)
    expect(await sync('review')).toMatchObject(review)
    expect(await sync(paid)).toMatchObject(review)
    expect(await sync(refunding)).toMatchObject(review)
    expect(await sync({...paid,id:'failed',kind:'refund_failed'})).toMatchObject(review)
    expect(await book.canRead('alice','v1')).toBe(true)
    await expect(buy()).rejects.toMatchObject({statusCode:409})
    const refunded=[{id:paid.orderId,state:'refunded',readable:false,reason:null}]
    expect(await sync({...paid,id:'full',kind:'refunded'})).toMatchObject(refunded)
    expect(await sync('review')).toMatchObject(refunded)
    expect(await sync(paid)).toMatchObject(refunded)
    expect((await buy()).id).not.toBe(paid.orderId)
  }finally{await app.close();await rm(dir,{recursive:true,force:true})}
})

it('先收到退款结果，后到的支付成功也不能授权',async()=>{
  const e=event(await buy())
  await book.applyVerified({...e,kind:'refunded',id:'refund-first'})
  await book.applyVerified(e)
  expect(await book.canRead('alice','v1')).toBe(false)
})

it('第二轮退款查单即使复用相同结果编号也能更新状态，旧通知不能重放',async()=>{
  const e=event(await buy())
  const refund={...e,kind:'refunding' as const,id:'refund'}
  const failed={...e,kind:'refund_failed' as const,id:'failed'}
  await book.applyQuery(e)
  await book.applyVerified(refund)
  await book.applyQuery(failed)
  await book.applyVerified(refund)
  expect(await book.unsettled()).toEqual([])
  for(let i=0;i<2;i++){
    await book.applyQuery(refund)
    expect(await book.unsettled()).toMatchObject([{state:'refunding'}])
    await book.applyQuery(failed)
    expect(await book.unsettled()).toEqual([])
  }
  expect(await book.canRead('alice','v1')).toBe(true)
})

it('每五分钟查单，首次网络失败后下一次补发',async()=>{
  const e=event(await buy())
  vi.useFakeTimers({toFake:['setInterval','clearInterval']})
  const lookup=vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(e)
  const errors=vi.fn()
  const stop=startReconciliation(async recent=>recent?[]:book.unsettled(),async order=>{
    const event=await lookup(order)
    if(event)await book.applyQuery(event)
  },errors)
  try {
    await vi.advanceTimersByTimeAsync(299999)
    expect(lookup).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await vi.waitFor(()=>expect(errors).toHaveBeenCalledOnce())
    await vi.advanceTimersByTimeAsync(300000)
    await vi.waitFor(async()=>expect(await book.canRead('alice','v1')).toBe(true))
  } finally { stop();vi.useRealTimers() }
})

it('批量查单排队期间另一路已确认付款，轮到该单时使用最新交易号',async()=>{
  const target=await buy()
  await db.query("UPDATE orders SET created_at=now()-interval '1 minute' WHERE id=$1",[target.id])
  const first=await book.checkout('bob','book','android')
  const identity={buyer:'alice',sessionKey:'test'}
  const app=Fastify()
  let trade:string|null|undefined
  vi.useFakeTimers({toFake:['setInterval','clearInterval']})
  try{
    registerCommerce(app,db,{
      appid:'test',origin:'https://shop.example.com',exchange:async()=>identity,approvals:[],sales:false,
      gateway:{goodsId:()=>'unused',sign:async()=>({}),lookup:async order=>{
        if(order.id===first.id)await book.applyQuery(event(target))
        else trade=order.trade
        return null
      }}
    },()=>identity,catalog(db,'unused'))
    await vi.advanceTimersByTimeAsync(5000)
    await vi.waitFor(()=>expect(trade).toBeDefined())
    expect(trade).toBe('tx-'+target.id)
  }finally{await app.close();vi.useRealTimers()}
})

it('关单后迟到通知等待复查，复查确认后才授权',async()=>{
  const e=event(await buy())
  await book.applyVerified({...e,id:'closed',kind:'closed'})
  await book.applyVerified(e)
  expect(await book.canRead('alice','v1')).toBe(false)
  expect((await book.unsettled())[0].state).toBe('review')
  await book.applyQuery(e)
  expect(await book.canRead('alice','v1')).toBe(true)
})

it('迟到付款通知触发复查后，重复的查单关单结果也能解除复核',async()=>{
  const e=event(await buy())
  const closed={...e,id:'closed',kind:'closed' as const}
  await book.applyQuery(closed)
  await book.applyVerified(e)
  expect(await book.unsettled()).toMatchObject([{state:'review'}])
  await book.applyQuery(closed)
  expect(await book.unsettled()).toEqual([])
  expect((await buy()).id).not.toBe(e.orderId)
})

it('新单存在时保留旧单冲突，交由售后核实',async()=>{
  const e=event(await buy())
  await book.applyVerified({...e,id:'closed',kind:'closed'})
  const next=event(await buy())
  await book.applyVerified(e)
  await book.applyQuery(e)
  expect((await book.unsettled()).map(o=>o.state)).toContain('review')
  expect(await book.canRead('alice','v1')).toBe(false)
  await book.applyQuery({...next,id:'next-closed',kind:'closed'})
  await book.applyQuery(e)
  expect(await book.unsettled()).toEqual([])
  expect(await book.canRead('alice','v1')).toBe(true)
})

it('换版不改变旧单，停发时到账进入待售后清单',async()=>{
  const e=event(await buy())
  await db.exec(`UPDATE versions SET state='blocked';
    INSERT INTO versions(id,product,meta,state) VALUES
    ('v2','book','{"priceFen":1990,"license":"新版","version":"2.0"}','preview')`)
  await book.applyVerified(e)
  expect((await book.unsettled())[0]).toMatchObject({state:'support',version_id:'v1'})
  await expect(buy()).rejects.toThrow()
  expect(await book.canRead('alice','v2')).toBe(false)
  await db.exec("UPDATE versions SET state='offline' WHERE id='v1'")
  expect(await book.canRead('alice','v1')).toBe(true)
})

it('买家离开收银台后每五秒查一次新单，结束服务时停止',async()=>{
  const order=await buy()
  vi.useFakeTimers({toFake:['setInterval','clearInterval']})
  const sync=vi.fn(async()=>{})
  const stop=startReconciliation(async recent=>recent?[order]:[],sync,vi.fn())
  try{
    await vi.advanceTimersByTimeAsync(5000)
    expect(sync).toHaveBeenCalledWith(order)
    stop()
    await vi.advanceTimersByTimeAsync(5000)
    expect(sync).toHaveBeenCalledTimes(1)
  }finally{stop();vi.useRealTimers()}
})
