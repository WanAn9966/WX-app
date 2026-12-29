import { beforeAll, afterAll, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PDFDocument } from 'pdf-lib'
import { zipSync } from 'fflate'
import type { Release } from '../api/src/release'
import { createApp } from '../api/src/app'
import { checkSize } from '../api/src/storage'

const root = await mkdtemp(join(tmpdir(), 'study-catalog-'))
const config = { root, password: 'local-test-pass' }
let app: Awaited<ReturnType<typeof createApp>>
let cookie: string
const input = {
  title:'校园二手交易', kind:'project', priceFen:2990, tags:['Java'], version:'1.0',
  audience:'Java 初学者', description:'项目示例', contents:'源码与部署文档', preview:'公开样例',
  license:'仅个人学习', contact:'示例店主', environment:'Java 17', approved:true
}
const zip = (text: string) => Buffer.from(zipSync({'hello.txt': Buffer.from(text)}, {level:0}))
async function login() {
  const res = await app.inject({method:'POST',url:'/login',payload:{password:config.password}})
  expect(res.statusCode).toBe(200)
  cookie = String(res.headers['set-cookie']).split(';')[0]
}
beforeAll(async () => {
  app = await createApp(config)
  app.addHook('preHandler',async(req,reply)=>{
    if(req.headers['x-test-abort'])reply.raw.destroy()
  })
  await login()
}, 30000)
afterAll(async () => {
  await app.close()
  await rm(root,{recursive:true,force:true})
}, 20000)

const post = (url: string, payload: object = {}) =>
  app.inject({method:'POST',url,headers:{cookie},payload})
const draft = async (changes = {}) => {
  const res = await post('/owner/drafts',{...input,...changes})
  expect(res.statusCode).toBe(201)
  return res.json().id as string
}
const upload = (id:string, data:Buffer, name='source.zip', op='file') =>
  app.inject({method:'PUT',url:'/owner/'+id+'/'+op+'?name='+encodeURIComponent(name),
    headers:{cookie,'content-type':'application/octet-stream'},payload:data})
const read = (id:string) => app.inject({method:'GET',url:'/owner/'+id+'/file',headers:{cookie}})
const list = async () => (await app.inject({method:'GET',url:'/owner/items',headers:{cookie}})).json()
const catalog = async () => (await app.inject({method:'GET',url:'/catalog'})).json()

it('匿名、错误口令和跨站请求均不能管理商品', async () => {
  expect((await app.inject('/owner/items')).statusCode).toBe(403)
  expect((await app.inject({method:'POST',url:'/owner/drafts',payload:input})).statusCode).toBe(403)
  expect((await app.inject({method:'POST',url:'/login',payload:{password:'bad'}})).statusCode).toBe(403)
  expect((await app.inject({method:'POST',url:'/owner/drafts',headers:{cookie,origin:'https://other.invalid'},payload:input})).statusCode).toBe(403)
})

it('30 天后服务端拒绝旧登录，重新登录会撤销先前的会话',async()=>{
  const earlier=cookie
  await login()
  expect((await app.inject({url:'/owner/items',headers:{cookie:earlier}})).statusCode).toBe(403)
  const now=Date.now()
  const clock=vi.spyOn(Date,'now').mockReturnValue(now+30*24*60*60*1000+1000)
  try{
    expect((await app.inject({url:'/owner/items',headers:{cookie}})).statusCode).toBe(403)
  }finally{clock.mockRestore()}
  await login()
  expect((await app.inject({url:'/owner/items',headers:{cookie}})).statusCode).toBe(200)
})

it('已登记替换的草稿在原件传输失败后可以用原修订号安全重试',async()=>{
  const {id,revision}=(await post('/owner/drafts',{...input,replacing:true,draftId:randomUUID()})).json()
  const put=(payload:Buffer)=>app.inject({method:'PUT',url:'/owner/'+id+'/file?name=retry.zip&revision='+revision,
    headers:{cookie,'content-type':'application/octet-stream'},payload})
  expect((await put(Buffer.from('partial'))).statusCode).toBe(422)
  expect((await post('/owner/'+id+'/preview')).statusCode).toBe(422)
  const bytes=zip('complete')
  expect((await put(bytes)).statusCode).toBe(200)
  expect((await put(zip('late'))).statusCode).toBe(409)
  expect((await read(id)).rawPayload).toEqual(bytes)
})

it('A01 空文件、超限、伪装、损坏与中断均不生成可预览原件', async () => {
  const id = await draft()
  expect(() => checkSize(200000000)).not.toThrow()
  expect(() => checkSize(200000001)).toThrow()
  for (const [bytes,name] of [[Buffer.alloc(0),'0.zip'], [Buffer.from('PK'),'a.zip'], [Buffer.from('%PDF-1.7'),'a.pdf'],[zip('x'),'a.exe']] as const) {
    expect((await upload(id,bytes,name)).statusCode).toBe(422)
  }
  const broken = zip('hello')
  broken[broken.indexOf('hello',40)] ^= 1
  expect((await upload(id,broken)).statusCode).toBe(422)
  const corrupt = zip('payload')
  corrupt[corrupt.indexOf('payload')] ^= 1
  expect((await upload(id,corrupt)).statusCode).toBe(422)
  const oversized = await app.inject({method:'PUT',url:'/owner/'+id+'/file?name=a.zip',
    headers:{cookie,'content-type':'application/octet-stream','content-length':'200000001'},payload:zip('x')})
  expect(oversized.statusCode).toBe(422)
  const interrupted = await app.inject({method:'PUT',url:'/owner/'+id+'/file?name=a.zip',
    headers:{cookie,'content-type':'application/octet-stream','content-length':'200'},payload:zip('x')})
  expect(interrupted.statusCode).toBe(422)
  expect((await post('/owner/'+id+'/preview')).statusCode).toBe(422)
  expect((await list()).find((x:any)=>x.id===id)).toMatchObject({state:'draft',file:null})
})

it('缺少文字样例或销售授权不能展示，正式上架入口关闭', async () => {
  const id = await draft({preview:'',approved:false})
  const pdf = await PDFDocument.create()
  pdf.addPage()
  expect((await upload(id,Buffer.from(await pdf.save()),'笔记.pdf')).statusCode).toBe(200)
  expect((await post('/owner/'+id+'/preview')).statusCode).toBe(422)
  expect((await post('/owner/'+id+'/edit',{...input,approved:false})).statusCode).toBe(200)
  expect((await post('/owner/'+id+'/preview')).statusCode).toBe(422)
  expect((await post('/owner/'+id+'/edit',input)).statusCode).toBe(200)
  expect((await post('/owner/'+id+'/publish')).statusCode).toBe(403)
  expect(await catalog()).toEqual([])
})

it('A02 A07 换版和改价保留旧文件，公开字段不泄露原件，普通下架和紧急停发互相独立', async () => {
  const id = await draft()
  const first = zip('v1')
  expect((await upload(id,first)).statusCode).toBe(200)
  expect((await post('/owner/'+id+'/preview')).statusCode).toBe(200)
  const items = await catalog()
  expect(items[0].id).not.toBe(id)
  expect(items[0]).toMatchObject({title:input.title,preview:'公开样例',priceFen:2990,filename:'source.zip',icon:'CodeXml',tone:'blue'})
  expect(JSON.stringify(items)).not.toMatch(/sha256|storage|approved|objects|sourcePath|fileKey/)
  expect((await app.inject('/owner/'+id+'/file')).statusCode).toBe(403)
  expect((await upload(id,zip('overwrite'))).statusCode).toBe(409)
  expect((await post('/owner/'+id+'/price',{priceFen:1990})).statusCode).toBe(200)
  expect((await catalog())[0].priceFen).toBe(1990)
  const next = await draft({parentId:id,version:'2.0'})
  const second = zip('v2')
  await upload(next,second)
  expect((await post('/owner/'+next+'/preview')).statusCode).toBe(200)
  expect((await catalog())[0].id).toBe(items[0].id)
  expect(items[0].id).not.toBe(next)
  expect((await list()).find((x:any)=>x.id===id).reason).toBe('换版自动下架')
  expect((await catalog()).map((x:any)=>x.version)).toEqual(['2.0'])
  expect((await read(id)).rawPayload).toEqual(first)
  expect((await read(next)).rawPayload).toEqual(second)
  expect((await post('/owner/'+next+'/offline')).statusCode).toBe(200)
  expect(await catalog()).toEqual([])
  expect((await read(next)).rawPayload).toEqual(second)
  expect((await list()).find((x:any)=>x.id===next).reason).toBe('店主普通下架')
  expect((await post('/owner/'+id+'/block',{reason:'泄露风险'})).statusCode).toBe(200)
  expect((await read(id)).statusCode).toBe(403)
  expect((await post('/owner/'+id+'/preview')).statusCode).toBe(409)
  expect((await post('/owner/'+id+'/review',{approved:true})).statusCode).toBe(200)
  expect(await catalog()).toEqual([])
  expect((await read(id)).rawPayload).toEqual(first)
})

it('草稿创建响应丢失后并发重试只创建一个商品，保留待上传状态与版本号',async()=>{
  const count=(await list()).length
  const draftId=randomUUID()
  const body={...input,draftId,replacing:true}
  const requests=await Promise.all([post('/owner/drafts',body),post('/owner/drafts',body)])
  expect(requests.map(r=>r.statusCode)).toEqual([201,201])
  const first={id:draftId,revision:expect.any(String)}
  expect(requests.map(r=>r.json())).toEqual(expect.arrayContaining([first,{...first,reused:true}]))
  const rows=await list()
  expect(rows).toHaveLength(count+1)
  const row=rows.find((v:any)=>v.id===draftId)
  expect(row).toMatchObject({state:'draft',pending:true,file:null,meta:input})
  expect(row.product).not.toBe(draftId)
  for(const res of requests)expect(res.json().revision).toBe(row.revision)
  expect((await post('/owner/drafts',body)).json()).toEqual({id:draftId,revision:row.revision,reused:true})
})

it('旧客户端可分别新建同名商品，换版草稿只能复用原商品',async()=>{
  const parentId=await draft(), other=await draft()
  const rows=await list()
  const product=rows.find((v:any)=>v.id===parentId).product
  expect(rows.find((v:any)=>v.id===other).product).not.toBe(product)
  const body={...input,parentId,draftId:randomUUID(),version:'2.0'}
  const created=await post('/owner/drafts',body)
  expect(created.statusCode).toBe(201)
  expect((await post('/owner/drafts',body)).json()).toEqual({...created.json(),reused:true})
  for(const parentId of [other,''])
    expect((await post('/owner/drafts',{...body,parentId})).statusCode).toBe(409)
  const after=await list()
  expect(after).toHaveLength(rows.length+1)
  expect(after.find((v:any)=>v.id===body.draftId)).toMatchObject({product,meta:{version:'2.0'}})
})

it('创建草稿重试拒绝覆盖不同内容、已有原件或已展示的版本',async()=>{
  const draftId=randomUUID()
  const body={...input,draftId}
  await draft({draftId})
  for(const changes of [{title:'另一份资料'},{replacing:true}])
    expect((await post('/owner/drafts',{...body,...changes})).statusCode).toBe(409)
  expect((await upload(draftId,zip('v1'))).statusCode).toBe(200)
  expect((await post('/owner/drafts',body)).statusCode).toBe(409)
  expect((await post('/owner/'+draftId+'/preview')).statusCode).toBe(200)
  expect((await post('/owner/drafts',body)).statusCode).toBe(409)
  expect((await list()).find((v:any)=>v.id===draftId)).toMatchObject({state:'preview',meta:input})
  await post('/owner/'+draftId+'/offline')
})

it('另一个窗口已登记换件时，即使说明相同也不能复用初次创建的修订号',async()=>{
  const body={...input,draftId:randomUUID(),replacing:true}
  const first=(await post('/owner/drafts',body)).json()
  const edit=await post('/owner/'+first.id+'/edit',{...input,replacing:true,revision:first.revision})
  expect(edit.statusCode).toBe(200)
  expect(edit.json().revision).not.toBe(first.revision)
  expect((await post('/owner/drafts',body)).statusCode).toBe(409)
  const put=await app.inject({method:'PUT',url:'/owner/'+first.id+'/file?name=other.zip&revision='+edit.json().revision,
    headers:{cookie,'content-type':'application/octet-stream'},payload:zip('other')})
  expect(put.statusCode).toBe(200)
})

it('创建草稿拒绝非 UUID v4 的 draftId',async()=>{
  for(const draftId of [null,'','id','9be483e4-4dc2-118f-9d49-6ba95946a1d1',[randomUUID()]])
    expect((await post('/owner/drafts',{...input,draftId})).statusCode).toBe(422)
})

it('中文商品信息在各字段允许长度内可创建及保存，超过单字段上限仍拒绝',async()=>{
  const text='计算机'.repeat(1250)
  const details={...input,audience:text,description:text,contents:text,environment:text,license:text,contact:text,preview:text}
  const id=await draft(details)
  expect((await post('/owner/'+id+'/edit',{...details,preview:'新'+text})).statusCode).toBe(200)
  expect((await post('/owner/'+id+'/edit',{...details,preview:'字'.repeat(4001)})).statusCode).toBe(422)
  expect((await list()).find((row:any)=>row.id===id).meta.preview).toBe('新'+text)
})

it('改价、停发和复核缺少参数时拒绝操作并保留原状态',async()=>{
  const id=await draft()
  const path='/owner/'+id
  const submit=(action:string)=>app.inject({url:path+'/'+action,method:'POST',headers:{cookie}})
  await upload(id,zip('test'))
  await post(path+'/preview')
  expect((await submit('price')).statusCode).toBe(422)
  expect((await submit('block')).statusCode).toBe(422)
  expect((await list()).find((row:any)=>row.id===id)).toMatchObject({state:'preview',meta:{priceFen:2990}})
  await post(path+'/block',{reason:'核对'})
  expect((await submit('review')).statusCode).toBe(409)
  expect((await list()).find((row:any)=>row.id===id).state).toBe('blocked')
})

it('替换失败后重新打开草稿不能把新说明与旧原件一起展示', async()=>{
  const id=await draft()
  await upload(id,zip('old'))
  const changed={...input,description:'新版说明'}
  await post('/owner/'+id+'/edit',{...changed,replacing:true})
  expect((await post('/owner/'+id+'/preview')).statusCode).toBe(422)
  expect((await upload(id,Buffer.from('bad'))).statusCode).toBe(422)
  expect((await list()).find((x:any)=>x.id===id).pending).toBe(true)
  await post('/owner/'+id+'/edit',changed)
  expect((await post('/owner/'+id+'/preview')).statusCode).toBe(422)
  const replacement=zip('new')
  expect((await upload(id,replacement)).statusCode).toBe(200)
  expect((await post('/owner/'+id+'/preview')).statusCode).toBe(200)
  expect((await read(id)).rawPayload).toEqual(replacement)
})

it('开始取件时连接断开，传输记录标为中断',async()=>{
  await login()
  const version=await draft()
  const zipBytes=zip('abort')
  await upload(version,zipBytes)
  await post('/owner/'+version+'/preview')
  const opened=await app.inject({method:'POST',url:'/sessions'})
  const {id,code}=opened.json()
  const device=String(opened.headers['set-cookie']).split(';')[0]
  expect((await post('/owner/downloads/'+id+'/confirm',{version,code})).statusCode).toBe(200)
  const address=await app.listen({host:'127.0.0.1',port:0})
  await expect(fetch(address+'/sessions/'+id+'/file',{method:'POST',headers:{cookie:device,'x-test-abort':'1'}})).rejects.toThrow()
  await expect.poll(async()=>{
    const records=await app.inject({url:'/owner/downloads',headers:{cookie}})
    return records.json()[0]?.state
  }).toBe('interrupted')
  const retry=await app.inject({method:'POST',url:'/sessions',headers:{cookie:device}})
  const next=retry.json()
  await post('/owner/downloads/'+next.id+'/confirm',{version,code:next.code})
  const result=await app.inject({method:'POST',url:'/sessions/'+next.id+'/file',headers:{cookie:device}})
  expect(result.rawPayload).toEqual(zipBytes)
})

it('重启后登录与原件仍可用，损坏时阻止展示，退出后旧会话失效',async()=>{
  const id = await draft()
  const bytes = zip('saved')
  await upload(id,bytes)
  await app.close()
  app = await createApp(config)
  expect((await app.inject({url:'/owner/items',headers:{cookie}})).statusCode).toBe(200)
  expect((await read(id)).rawPayload).toEqual(bytes)
  const file = (await list()).find((x:any)=>x.id===id).file
  await writeFile(join(root,'objects',file.sha256), 'damaged')
  expect((await post('/owner/'+id+'/preview')).statusCode).toBe(409)
  expect((await upload(id,zip('wrong'),'source.zip','restore')).statusCode).toBe(422)
  expect((await upload(id,bytes,'source.zip','restore')).statusCode).toBe(200)
  expect((await read(id)).rawPayload).toEqual(bytes)
  await post('/logout')
  expect((await read(id)).statusCode).toBe(403)
},30000)

it('扫码取件必须店主授权，其他浏览器不能领取，原浏览器只接收一次 PDF 和 ZIP',async()=>{
  await login()
  const pdf=await PDFDocument.create()
  pdf.addPage()
  for(const [name,bytes] of [['讲义.pdf',Buffer.from(await pdf.save())],['源码.zip',zip('code')]] as const){
    const version=await draft()
    await upload(version,bytes,name)
    await post('/owner/'+version+'/preview')
    const opened=await app.inject({method:'POST',url:'/sessions'})
    const {id,code}=opened.json()
    const device=String(opened.headers['set-cookie']).split(';')[0]
    const url='/owner/downloads/'+id+'/confirm'
    expect((await app.inject({method:'POST',url,payload:{version,code}})).statusCode).toBe(403)
    expect((await post(url,{version,code})).statusCode).toBe(200)
    const get=(cookie:string)=>app.inject({method:'POST',url:'/sessions/'+id+'/file',headers:{cookie}})
    expect((await get('pickup='+'a'.repeat(64))).statusCode).toBe(403)
    const res=await get(device)
    expect(res.rawPayload).toEqual(bytes)
    expect((await get(device)).statusCode).toBe(403)
    const records=await app.inject({url:'/owner/downloads',headers:{cookie}})
    expect(records.json()[0]).toMatchObject({version_id:version,state:'finished'})
  }
})


it('开启私有镜像后上传并补回丢失的原件，镜像失败时不登记商品文件',async()=>{
  await app.close()
  const bytes=zip('mirror')
  let stored=false
  app=await createApp({...config,mirror:{
    async put(){
      if(stored)throw new Error('test offline')
      stored=true
    },
    async recover(dir,file){await writeFile(join(dir,file.sha256),bytes)}
  }})
  await login()
  const id=await draft()
  expect((await upload(id,bytes)).statusCode).toBe(200)
  expect(stored).toBe(true)
  const row=(await list()).find((item:any)=>item.id===id)
  await rm(join(root,'objects',row.file.sha256))
  expect((await read(id)).rawPayload).toEqual(bytes)
  const second=await draft()
  expect((await upload(second,zip('offline'))).statusCode).toBe(503)
  expect((await list()).find((item:any)=>item.id===second).file).toBeNull()
},30000)

it('保存说明到上传之间发生另一次编辑，旧请求不能迟到换掉新原件',async()=>{
  await app.close()
  app=await createApp(config)
  await login()
  const id=await draft()
  const path='/owner/'+id
  const stale=(await post(path+'/edit',{...input,description:'旧说明',replacing:true})).json()
  expect((await post(path+'/edit',{...input,description:'新说明',replacing:true})).statusCode).toBe(200)
  expect((await upload(id,zip('latest'),'new.zip')).statusCode).toBe(200)
  const old=await app.inject({method:'PUT',url:path+'/file?name=old.zip&revision='+stale.revision,
    headers:{cookie,'content-type':'application/octet-stream'},payload:zip('earlier')})
  expect(old.statusCode).toBe(409)
  expect((await post(path+'/preview',{revision:stale.revision})).statusCode).toBe(409)
  expect((await list()).find((row:any)=>row.id===id)).toMatchObject({
    state:'draft',pending:false,file:{filename:'new.zip'},meta:{description:'新说明'}})
})

it('旧上传晚完成不能覆盖新文件，也不能让新一轮待上传的说明通过预览',async()=>{
  await app.close()
  let started!:()=>void,finish!:()=>void
  const uploading=new Promise<void>(resolve=>{started=resolve})
  const resume=new Promise<void>(resolve=>{finish=resolve})
  app=await createApp({...config,mirror:{
    async put(_dir,file){
      if(file.filename==='earlier.zip'){
        started()
        await resume
      }
    },
    async recover(){throw new Error('未预期的原件恢复')}
  }})
  await login()
  const id=await draft()
  const path='/owner/'+id
  const slow=upload(id,zip('earlier'),'earlier.zip').then(res=>res.statusCode)
  try{
    await uploading
    expect((await post(path+'/edit',{...input,description:'新版说明',replacing:true})).statusCode).toBe(200)
    expect((await upload(id,zip('latest'),'latest.zip')).statusCode).toBe(200)
    expect((await post(path+'/edit',{...input,description:'待上传说明',replacing:true})).statusCode).toBe(200)
  }finally{finish()}
  expect(await slow).toBe(409)
  expect((await list()).find((row:any)=>row.id===id)).toMatchObject({pending:true,file:{filename:'latest.zip'}})
  expect((await post(path+'/preview')).statusCode).toBe(422)
},30000)

it('小程序商品按正式发布时间排序，重复发布不会改变顺序',async()=>{
  await app.close()
  const origin='https://shop.example.com'
  const approvals:Release['approvals']=[]
  app=await createApp({...config,release:{
    origin,appid:'wx1111111111111111',sales:false,approvals,
    exchange:async()=>{throw new Error('访客浏览不需登录')}
  }})
  await login()
  const first=await draft({title:'先在本机预览'}), second=await draft({title:'先发布到小程序'})
  for(const id of [first,second]){
    await upload(id,zip(id))
    expect((await post('/owner/'+id+'/preview')).statusCode).toBe(200)
    approvals.push({versionId:id,kind:'project',priceFen:2990,platforms:[],reference:'test'})
  }
  for(const id of [second,first,second]){
    expect((await post('/owner/'+id+'/publish')).statusCode).toBe(200)
  }
  const response=await app.inject({url:'/catalog',headers:{host:'shop.example.com','x-forwarded-proto':'https'}})
  expect(response.json()).toMatchObject([{versionId:first},{versionId:second}])
},30000)

it('买家下单恢复云端原件时店主可立即停发，恢复后不会签出旧订单',async()=>{
  await app.close()
  let started!:()=>void,finish!:()=>void
  const recovering=new Promise<void>(resolve=>{started=resolve})
  const resume=new Promise<void>(resolve=>{finish=resolve})
  const bytes=zip('recover-before-checkout')
  const headers={host:'shop.example.com','x-forwarded-proto':'https'}
  const approvals:Release['approvals']=[]
  const sign=vi.fn(async()=>({signData:'test'}))
  app=await createApp({...config,mirror:{
    async put(){},
    async recover(dir,file){
      started()
      await resume
      await writeFile(join(dir,file.sha256),bytes)
    }
  },release:{
    origin:'https://shop.example.com',appid:'wx1111111111111111',mode:'1',sales:true,approvals,
    exchange:async()=>({buyer:'test',sessionKey:'key'}),
    gateway:{sign,goodsId:()=> 'item',lookup:async()=>null}
  }})
  await login()
  const id=await draft()
  const path='/owner/'+id
  await upload(id,bytes)
  await post(path+'/preview')
  approvals.push({versionId:id,kind:'project',priceFen:2990,platforms:['android'],reference:'test'})
  expect((await post(path+'/publish')).statusCode).toBe(200)
  const row=(await list()).find((item:any)=>item.id===id)
  await rm(join(root,'objects',row.file.sha256))
  const loginRes=await app.inject({url:'/wechat/login',method:'POST',headers,payload:{code:'test'}})
  const buyer={...headers,authorization:'Bearer '+loginRes.json().token}
  const pending=app.inject({url:'/me/orders',method:'POST',headers:buyer,
    payload:{product:row.product,versionId:id,platform:'android',price:2990}}).then(res=>res.statusCode)
  await recovering
  let blocked=false
  const block=post(path+'/block',{reason:'暂停交付'}).then(res=>{blocked=res.statusCode===200})
  try{await vi.waitFor(()=>expect(blocked).toBe(true),{timeout:2000})}
  finally{finish();await block;await pending}
  expect(await pending).toBe(409)
  expect(sign).not.toHaveBeenCalled()
  expect((await app.inject({url:'/me/orders',headers:buyer})).json()).toEqual([])
},30000)
