import { PGlite } from '@electric-sql/pglite'
import { readFile } from 'node:fs/promises'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { orderBook, type Order } from '../api/src/orders'
import { startReconciliation } from '../api/src/reconcile'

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
  await expect(book.applyVerified({...next,transaction:e.transaction})).rejects.toThrow()
  await book.applyVerified(next)
  await book.applyVerified({...e,kind:'refunded',id:'repeat-refund'})
  expect(await book.canRead('alice','v1')).toBe(true)
})

it('先收到退款结果，后到的支付成功也不能授权',async()=>{
  const e=event(await buy())
  await book.applyVerified({...e,kind:'refunded',id:'refund-first'})
  await book.applyVerified(e)
  expect(await book.canRead('alice','v1')).toBe(false)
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

it('关单后迟到通知等待复查，复查确认后才授权',async()=>{
  const e=event(await buy())
  await book.applyVerified({...e,id:'closed',kind:'closed'})
  await book.applyVerified(e)
  expect(await book.canRead('alice','v1')).toBe(false)
  expect((await book.unsettled())[0].state).toBe('review')
  await book.applyQuery(e)
  expect(await book.canRead('alice','v1')).toBe(true)
})

it('新单存在时保留旧单冲突，交由售后核实',async()=>{
  const e=event(await buy())
  await book.applyVerified({...e,id:'closed',kind:'closed'})
  await buy()
  await book.applyVerified(e)
  await book.applyQuery(e)
  expect((await book.unsettled()).map(o=>o.state)).toContain('review')
  expect(await book.canRead('alice','v1')).toBe(false)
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
