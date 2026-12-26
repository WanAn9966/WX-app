import {it,expect,afterAll,beforeAll} from 'vitest'
import {mkdtemp,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createApp} from '../api/src/app'
import {allowed} from '../api/src/channel'
import {seed} from './order-sample'

const root=await mkdtemp(join(tmpdir(),'orders-'))
const password='test'
let app:Awaited<ReturnType<typeof createApp>>
beforeAll(async()=>{
  await seed(root)
  app=await createApp({root,password,identify:async req=>req.headers.authorization==='Bearer test-token'?'alice':undefined})
},30000)
afterAll(async()=>{
  await app?.close()
  await rm(root,{recursive:true,force:true})
},20000)

it('未获准的商品和系统不开放收款',()=>{
  for(const kind of ['project','interview','other'] as const)
    for(const platform of ['ios','android'] as const)expect(allowed(kind,platform)).toBe(false)
})
it('买家身份仅来自服务端，拒绝冒名和前端支付结果',async()=>{
  expect((await app.inject('/me/orders?buyer=alice')).statusCode).toBe(403)
  const headers={authorization:'Bearer test-token'}
  const rows=(await app.inject({url:'/me/orders?buyer=bob',headers})).json()
  expect(rows.map((r:any)=>r.id)).toEqual(['DEMO-101'])
  expect(rows[0]).toMatchObject({state:'paid',readable:true,price:2990,version:'1.0'})
  expect(JSON.stringify(rows)).not.toMatch(/alice|secret|transaction/)
  expect((await app.inject({method:'POST',url:'/me/orders',headers,payload:{paid:true}})).statusCode).toBe(403)
})
it('店主只读查单，区分停发、退款、复核和本单传输',async()=>{
  expect((await app.inject('/owner/orders')).statusCode).toBe(403)
  const login=await app.inject({method:'POST',url:'/login',payload:{password}})
  const headers={cookie:String(login.headers['set-cookie']).split(';')[0]}
  const rows=(await app.inject({url:'/owner/orders',headers})).json()
  expect(rows.find((r:any)=>r.id==='DEMO-101')).toMatchObject({downloads:[{state:'finished'}],events:[{kind:'paid'}]})
  expect(rows.find((r:any)=>r.id==='DEMO-102')).toMatchObject({state:'refunded',readable:false,downloads:[],events:[{kind:'refunded'}]})
  expect(rows.find((r:any)=>r.id==='DEMO-103')).toMatchObject({state:'support',readable:false})
  expect(rows.find((r:any)=>r.id==='DEMO-104')).toMatchObject({state:'review',readable:false})
  expect(JSON.stringify(rows)).not.toMatch(/secret|transaction|alice/)
  expect((await app.inject({method:'POST',url:'/owner/orders/DEMO-104/paid',headers})).statusCode).toBe(404)
  expect((await app.inject({url:'/me/orders',headers})).statusCode).toBe(403)
})
