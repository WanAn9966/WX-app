import {it,expect,vi} from 'vitest'
import {mkdtemp,rm,readdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {zipSync} from 'fflate'
import {createApp} from '../api/src/app'
import {configuredRelease,type Release} from '../api/src/release'
import type {Order} from '../api/src/orders'
import type {VerifiedEvent} from '../api/src/events'

const origin='https://shop.example.com'
const proxy={host:'shop.example.com','x-forwarded-proto':'https',origin}
const meta={title:'Java',kind:'interview',version:'1',priceFen:990,tags:[],approved:true,
  audience:'初学者',license:'个人学习',description:'说明',contents:'文件',environment:'电脑',preview:'示例',contact:'售后'}

it('无发布配置只允许本机，展示配置默认禁售，不完整或重复登记时拒绝启动',()=>{
  const setup={STUDY_PUBLIC_ORIGIN:origin,STUDY_WECHAT_APP_ID:'wx1111111111111111',STUDY_WECHAT_SECRET:'test'}
  const item={versionId:'id',kind:'project',priceFen:990,platforms:['android'],reference:'test'}
  expect(configuredRelease({})).toBeUndefined()
  expect(configuredRelease(setup)).toMatchObject({sales:false,approvals:[]})
  expect(()=>configuredRelease({STUDY_PUBLIC_ORIGIN:origin})).toThrow()
  for(const records of [[item,item],[{...item,reference:' '}],[{...item,platforms:['other']}],[{...item,priceFen:0}]])
    expect(()=>configuredRelease({...setup,STUDY_RELEASES:JSON.stringify(records)})).toThrow()
  const sales={...setup,STUDY_RELEASES:JSON.stringify([item]),STUDY_ENABLE_SALES:'true'}
  expect(()=>configuredRelease(sales)).toThrow()
  const channel={STUDY_XPAY_OFFER_ID:'test',STUDY_XPAY_APP_KEY:'test',STUDY_XPAY_ENV:'1',STUDY_XPAY_PRODUCTS:'{"book":"goods"}'}
  expect(()=>configuredRelease({...sales,...channel,STUDY_RELEASES:'[]'})).toThrow()
  expect(configuredRelease({...sales,...channel})?.sales).toBe(true)
})

it('公开入口隔离店主，微信收款查单、发货重试、退款撤权与回退',async()=>{
  const root=await mkdtemp(join(tmpdir(),'study-release-'))
  const lookup=vi.fn<(_:Order)=>Promise<VerifiedEvent|'unpaid'|'review'|null>>(async()=>null)
  const delivered=vi.fn(async(_order:Order)=>{})
  const sign=vi.fn(async(_order:Order,_key:string)=>({signData:'payload'}))
  const release:Release={origin,appid:'wx1111111111111111',mode:'1',sales:true,
    exchange:async code=>({buyer:code,sessionKey:'session-secret'}),gateway:{lookup,delivered,sign,goodsId:()=> 'goods01'},approvals:[]}
  const config={root,password:'local',release}
  let app=await createApp(config)
  try{
    const local=await app.inject({url:'/login',method:'POST',payload:{password:'local'}})
    const cookie=String(local.headers['set-cookie']).split(';')[0]
    const owner=(url:string,payload:object={})=>app.inject({url,method:'POST',headers:{cookie},payload})
    const post=(url:string,token:string,payload:object={})=>app.inject({url,method:'POST',headers:{...proxy,authorization:'Bearer '+token},payload})
    const login=async(code:string)=>{
      const res=await post('/wechat/login','',{code})
      expect(res.statusCode).toBe(200)
      expect(res.body).not.toContain('session-secret')
      return res.json().token as string
    }
    expect((await app.inject({url:'/owner/items',headers:{...proxy,cookie}})).statusCode).toBe(403)
    expect((await post('/login','',{password:'local'})).statusCode).toBe(403)
    expect((await app.inject({url:'/catalog',headers:{host:proxy.host}})).statusCode).toBe(403)
    expect((await app.inject({url:'/catalog',headers:{...proxy,origin:'https://unrelated.example.com'}})).statusCode).toBe(403)
    expect((await app.inject({url:'/me/orders',headers:proxy})).statusCode).toBe(401)
    for(const url of ['/me/other','/sessions/other','/assets/main.js'])
      expect((await app.inject({url,headers:proxy})).statusCode).toBe(403)
    const alice=await login('alice'),bob=await login('bob')
    const versionId=(await owner('/owner/drafts',meta)).json().id
    const bytes=Buffer.from(zipSync({'sample.txt':Buffer.from('hello')}))
    await app.inject({url:'/owner/'+versionId+'/file?name=java.zip',method:'PUT',headers:{cookie,'content-type':'application/octet-stream'},payload:bytes})
    const action=(type:string)=>owner('/owner/'+versionId+'/'+type)
    expect((await action('preview')).statusCode).toBe(200)
    const catalog=async(platform:string)=>(await app.inject({url:'/catalog?platform='+platform,headers:proxy})).json()
    expect(await catalog('android')).toEqual([])
    expect((await action('publish')).statusCode).toBe(409)
    release.approvals.push({kind:'interview',versionId,priceFen:990,platforms:['android'],reference:'test-only'})
    expect((await action('publish')).statusCode).toBe(200)
    const [item]=await catalog('android')
    expect(item).toMatchObject({versionId,purchasable:true})
    expect((await catalog('ios'))[0].purchasable).toBe(false)
    const cart={platform:'android',versionId,product:item.id,price:990}
    for(const bad of [{platform:'ios'},{price:1},{versionId:'other'}])
      expect((await post('/me/orders',alice,{...cart,...bad})).statusCode).toBeGreaterThanOrEqual(400)
    expect(sign).not.toHaveBeenCalled()
    const original=join(root,'objects',(await readdir(join(root,'objects')))[0])
    await writeFile(original,'damaged')
    expect((await post('/me/orders',alice,cart)).statusCode).toBe(503)
    expect(sign).not.toHaveBeenCalled()
    expect((await app.inject({url:'/owner/orders',headers:{cookie}})).json()).toEqual([])
    await writeFile(original,bytes)
    const buy=async()=>post('/me/orders',alice,cart)
    const {id,payment}=(await buy()).json()
    expect(payment).toEqual({signData:'payload'})
    expect(sign).toHaveBeenCalledWith(expect.objectContaining({id,price:990,buyer:'alice',goods_id:'goods01'}),'session-secret')
    const resume=()=>post('/me/orders',alice,{...cart,orderId:id})
    expect((await buy()).statusCode).toBe(409)
    expect((await resume()).statusCode).toBe(409)
    expect((await post('/me/orders/'+id+'/cancel',alice)).statusCode).toBe(409)
    expect(sign).toHaveBeenCalledTimes(1)
    lookup.mockResolvedValueOnce('unpaid')
    expect((await resume()).json().id).toBe(id)
    const sync='/me/orders/'+id+'/sync'
    expect((await post(sync,bob)).statusCode).toBe(404)
    const list=async()=>(await app.inject({url:'/me/orders',headers:{...proxy,authorization:'Bearer '+alice}})).json()
    await post(sync,alice,{paid:true})
    expect((await list())[0].readable).toBe(false)
    const paid={kind:'paid' as const,orderId:id,id:'event',transaction:'tx',buyer:'alice',product:item.id,price:990,platform:'android' as const}
    lookup.mockResolvedValueOnce({...paid,price:1})
    expect((await post(sync,alice)).statusCode).toBe(409)
    expect((await list())[0].readable).toBe(false)
    lookup.mockResolvedValueOnce('review')
    await post(sync,alice)
    expect((await list())[0]).toMatchObject({readable:false,state:'review'})
    lookup.mockResolvedValue(paid)
    await writeFile(original,'damaged')
    expect((await post(sync,alice)).statusCode).toBe(503)
    expect((await list())[0]).toMatchObject({state:'support',readable:false})
    expect(delivered).not.toHaveBeenCalled()
    await writeFile(original,bytes)
    delivered.mockRejectedValueOnce(new Error('provider offline'))
    expect((await post(sync,alice)).statusCode).toBe(503)
    const ownerRows=async()=>(await app.inject({url:'/owner/orders',headers:{cookie}})).json()
    expect((await ownerRows())[0].deliveryPending).toBe(true)
    await writeFile(original,'damaged after notification failure')
    expect.soft((await owner('/owner/orders/'+id+'/sync')).statusCode).toBe(503)
    expect.soft((await list())[0]).toMatchObject({state:'support',readable:false,deliveryPending:true})
    expect.soft(delivered).toHaveBeenCalledTimes(1)
    await writeFile(original,bytes)
    expect((await owner('/owner/orders/'+id+'/sync')).statusCode).toBe(200)
    expect((await ownerRows())[0].deliveryPending).toBe(false)
    expect((await post(sync,alice)).statusCode).toBe(200)
    expect(delivered).toHaveBeenCalledTimes(2)
    expect(await list()).toMatchObject([{product:item.id,contact:'售后',readable:true,state:'paid',events:[{kind:'paid'}]}])
    async function authorize(){
      const opened=await post('/sessions','')
      const session=opened.json()
      const headers={...proxy,cookie:String(opened.headers['set-cookie']).split(';')[0]}
      expect((await post('/me/downloads/'+session.id+'/confirm',alice,{order:id,code:session.code})).statusCode).toBe(200)
      return ()=>app.inject({method:'POST',url:'/sessions/'+session.id+'/file',headers})
    }
    const beforeSaleCheck=await authorize()
    await writeFile(original,Buffer.alloc(bytes.length))
    expect((await post('/me/orders',bob,cart)).statusCode).toBe(503)
    expect(await ownerRows()).toHaveLength(1)
    expect((await list())[0]).toMatchObject({state:'support',readable:false,reason:expect.stringContaining('原件')})
    const blocked=(await post('/sessions','')).json()
    expect((await post('/me/downloads/'+blocked.id+'/confirm',alice,{order:id,code:blocked.code})).statusCode).toBe(403)
    await writeFile(original,bytes)
    expect((await post(sync,alice)).statusCode).toBe(200)
    expect((await list())[0]).toMatchObject({state:'paid',readable:true})
    expect((await beforeSaleCheck()).statusCode).toBe(403)
    const afterSaleCheck=await authorize()
    expect((await afterSaleCheck()).rawPayload).toEqual(bytes)

    const refunding={...paid,id:'in-refund',kind:'refunding' as const}
    lookup.mockResolvedValueOnce(refunding)
    expect((await post(sync,alice)).statusCode).toBe(200)
    const unused=await authorize(),take=await authorize()
    await writeFile(original,'damaged after authorization')
    expect((await take()).statusCode).toBe(409)
    expect.soft((await list())[0]).toMatchObject({state:'support',readable:false,deliveryPending:false,downloads:[{state:'interrupted'},{state:'finished'}]})
    const denied=(await post('/sessions','')).json()
    expect.soft((await post('/me/downloads/'+denied.id+'/confirm',alice,{order:id,code:denied.code})).statusCode).toBe(403)
    await writeFile(original,bytes)
    lookup.mockResolvedValueOnce(refunding)
    expect((await post(sync,alice)).statusCode).toBe(200)
    expect((await list())[0]).toMatchObject({state:'refunding',readable:true,deliveryPending:false})
    expect.soft((await unused()).statusCode).toBe(403)
    const recovered=await authorize()
    expect((await recovered()).rawPayload).toEqual(bytes)
    expect(delivered).toHaveBeenCalledTimes(2)
    const opened=await post('/sessions','')
    const pickup=String(opened.headers['set-cookie'])
    expect(pickup).toContain('Secure')
    const qr=opened.json()
    const device={cookie:pickup.split(';')[0]}
    expect((await owner('/owner/downloads/'+qr.id+'/confirm',{version:versionId,code:qr.code})).statusCode).toBe(403)
    const localQr=(await app.inject({method:'POST',url:'/sessions',headers:device})).json()
    expect((await post('/me/downloads/'+localQr.id+'/confirm',alice,{order:id,code:localQr.code})).statusCode).toBe(403)
    expect((await app.inject({url:'/sessions/'+qr.id,headers:device})).statusCode).toBe(403)
    expect((await app.inject({method:'POST',url:'/sessions/'+qr.id+'/cancel',headers:device})).statusCode).toBe(403)
    expect((await post('/me/downloads/'+qr.id+'/confirm',alice,{order:id,code:qr.code})).statusCode).toBe(200)
    expect((await app.inject({method:'POST',url:'/sessions/'+qr.id+'/file',headers:device})).statusCode).toBe(403)
    expect((await app.inject({url:'/sessions/'+qr.id,headers:{...proxy,...device}})).json().state).toBe('ready')
    release.sales=false
    expect((await catalog('android'))[0].purchasable).toBe(false)
    expect((await post('/me/orders',bob,cart)).statusCode).toBe(403)
    lookup.mockResolvedValue({...paid,id:'refund',kind:'refunded'})
    await post(sync,alice)
    expect((await list())[0]).toMatchObject({readable:false,state:'refunded'})
    expect((await app.inject({method:'POST',url:'/sessions/'+qr.id+'/file',headers:{...proxy,cookie:pickup.split(';')[0]}})).statusCode).toBe(403)
    release.sales=true
    expect((await resume()).statusCode).toBe(409)
    const next=(await buy()).json()
    expect(next.id).not.toBe(id)
    await owner('/owner/'+versionId+'/price',{priceFen:1200})
    expect(await catalog('android')).toEqual([])
    release.approvals[0].priceFen=1200
    expect((await action('publish')).statusCode).toBe(200)
    lookup.mockResolvedValueOnce('unpaid')
    expect((await post('/me/orders',alice,{...cart,orderId:next.id})).json().id).toBe(next.id)
    expect(sign).toHaveBeenLastCalledWith(expect.objectContaining({id:next.id,price:990}),'session-secret')
    const cancelNext=()=>post('/me/orders/'+next.id+'/cancel',alice)
    lookup.mockResolvedValueOnce(paid)
    expect((await cancelNext()).statusCode).toBe(409)
    expect((await list())[0].state).toBe('pending')
    lookup.mockResolvedValueOnce('unpaid')
    expect((await cancelNext()).statusCode).toBe(200)
    expect((await list())[0].state).toBe('closing')
    expect((await post('/me/orders',alice,{...cart,price:1200})).statusCode).toBe(409)
    expect((await post('/me/orders',alice,{...cart,orderId:next.id})).statusCode).toBe(409)
    lookup.mockResolvedValue({...paid,id:'closed',kind:'closed',orderId:next.id})
    expect((await cancelNext()).statusCode).toBe(200)
    expect((await list())[0].state).toBe('closed')
    const retry=(await post('/me/orders',alice,{...cart,price:1200})).json()
    const retrySync=()=>post('/me/orders/'+retry.id+'/sync',alice)
    const retryPaid={...paid,id:'retry-paid',orderId:retry.id,price:1200,transaction:'tx-retry'}
    lookup.mockResolvedValueOnce(retryPaid)
    await writeFile(original,'damaged')
    expect((await retrySync()).statusCode).toBe(503)
    lookup.mockResolvedValueOnce({...retryPaid,id:'refunding',kind:'refunding'})
    expect((await retrySync()).statusCode).toBe(200)
    lookup.mockResolvedValue({...retryPaid,id:'failed',kind:'refund_failed'})
    expect((await retrySync()).statusCode).toBe(503)
    await writeFile(original,bytes)
    expect((await retrySync()).statusCode).toBe(200)
    expect((await list())[0]).toMatchObject({state:'paid',readable:true,deliveryPending:true})
    expect(delivered).toHaveBeenCalledTimes(2)
    await action('offline')
    await action('preview')
    expect(await catalog('android')).toEqual([])
    await app.close()
    await expect(createApp({...config,release:{...release,mode:'0'}})).rejects.toThrow(/绑定/)
    app=await createApp(config)
    expect((await app.inject({url:'/me/orders',headers:{...proxy,authorization:'Bearer '+alice}})).statusCode).toBe(401)
  }finally{await app.close();await rm(root,{recursive:true,force:true})}
},60000)
