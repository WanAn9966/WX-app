import { PGlite } from '@electric-sql/pglite'
import { beforeAll,afterAll,it,expect } from 'vitest'
import {readFile} from 'node:fs/promises'
import { downloads } from '../api/src/downloads'

const db=new PGlite()
let now=100
const sessions=downloads(db,()=>now)
const create=()=>sessions.create('original')
beforeAll(async()=>{
  for(const file of ['001_catalog','002_orders','003_sessions','004_release'])
    await db.exec(await readFile('api/db/'+file+'.sql','utf8'))
  await db.exec(`INSERT INTO versions(id,product,meta,file,state)
    VALUES ('v1','p','{}','{"filename":"demo.pdf","bytes":40}','preview');
    INSERT INTO orders(id,buyer,product,version_id,price,license,platform,state,trade)
    VALUES ('o','alice','p','v1',990,'个人使用','android','paid','test')`)
},30000)
afterAll(()=>db.close())

it('同一浏览器在公网与本机的请求互相隔离，店主不能授权公网取件',async()=>{
  const web=downloads(db,()=>now,'public')
  const key='a'.repeat(64)
  const a=await web.create(key)
  await expect(sessions.confirm(a.id,a.code,'v1',null)).rejects.toThrow()
  await expect(web.confirm(a.id,a.code,'v1',null)).rejects.toThrow()
  const b=await sessions.create(key)
  await expect(web.confirm(b.id,b.code,'o','alice')).rejects.toThrow()
  await web.confirm(a.id,a.code,'o','alice')
  await sessions.confirm(b.id,b.code,'v1',null)
  for(const [wrong,id] of [[sessions,a.id],[web,b.id]] as const){
    await expect(wrong.status(id,key)).rejects.toThrow()
    await expect(wrong.cancel(id,key)).rejects.toThrow()
    await expect(wrong.claim(id,key)).rejects.toThrow()
  }
  expect(await web.claim(a.id,key)).toBe('v1')
  expect(await sessions.claim(b.id,key)).toBe('v1')
  await expect(sessions.start(a.id)).rejects.toThrow()
  await expect(web.start(b.id)).rejects.toThrow()
  await web.start(a.id)
  await sessions.start(b.id)
})

it('原件待修复时校验、领取和开始传输均被阻止',async()=>{
  const s=await create()
  const pending=(value:boolean)=>db.query('UPDATE orders SET file_pending=$1 WHERE id=$2',[value,'o'])
  try{
    await pending(true)
    await expect(sessions.confirm(s.id,s.code,'o','alice')).rejects.toThrow()
    await pending(false)
    await sessions.confirm(s.id,s.code,'o','alice')
    await pending(true)
    await expect(sessions.claim(s.id,'original')).rejects.toThrow()
    await pending(false)
    await sessions.claim(s.id,'original')
    await pending(true)
    await expect(sessions.start(s.id)).rejects.toThrow()
  }finally{await pending(false)}
})

it('错误校验码、未购账号和其他浏览器均无权领取，并发仅成功一次',async()=>{
  const s=await create()
  expect(s.code).toMatch(/^\d{4}$/)
  await expect(sessions.confirm(s.id,'wrong','o','alice')).rejects.toThrow()
  await expect(sessions.confirm(s.id,s.code,'o','bob')).rejects.toThrow()
  await sessions.confirm(s.id,s.code,'o','alice')
  await expect(sessions.claim(s.id,'other')).rejects.toThrow()
  const results=await Promise.allSettled([sessions.claim(s.id,'original'),sessions.claim(s.id,'original')])
  expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1)
  await sessions.finish(s.id,false)
  expect((await sessions.history())[0].state).toBe('interrupted')
})
it('刷新、取消、120 秒及 300 秒边界',async()=>{
  const first=await create(), second=await create()
  await expect(sessions.confirm(first.id,first.code,'o','alice')).rejects.toThrow()
  await sessions.cancel(second.id,'original')
  await expect(sessions.confirm(second.id,second.code,'o','alice')).rejects.toThrow()
  const third=await create()
  now+=120000
  await expect(sessions.confirm(third.id,third.code,'o','alice')).rejects.toThrow()
  const fourth=await create()
  await sessions.confirm(fourth.id,fourth.code,'o','alice')
  now+=300000
  await expect(sessions.claim(fourth.id,'original')).rejects.toThrow()
})
it('校验原件期间停发，即使恢复也不能开始发送',async()=>{
  const s=await create()
  await sessions.confirm(s.id,s.code,'v1',null)
  await sessions.claim(s.id,'original')
  await db.exec("UPDATE versions SET state='blocked'; UPDATE versions SET state='offline'")
  expect((await sessions.history())[0].state).toBe('interrupted')
  await expect(sessions.start(s.id)).rejects.toThrow()
})

it('紧急停发使店主授权失效，退款后重购也不能复用旧授权',async()=>{
  const s=await create()
  await sessions.confirm(s.id,s.code,'v1',null)
  await db.exec("UPDATE versions SET state='blocked'")
  await expect(sessions.claim(s.id,'original')).rejects.toThrow()
  await db.exec("UPDATE versions SET state='offline'")
  await expect(sessions.claim(s.id,'original')).rejects.toThrow()
  const b=await create()
  await sessions.confirm(b.id,b.code,'o','alice')
  await db.exec(`UPDATE orders SET state='refunded';
    INSERT INTO orders(id,buyer,product,version_id,price,license,platform,state,trade)
    VALUES ('o2','alice','p','v1',990,'个人使用','android','paid','new')`)
  await expect(sessions.claim(b.id,'original')).rejects.toThrow()
})
