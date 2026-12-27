import {afterAll,expect,it,vi} from 'vitest'
import {mkdtempSync,rmSync,readFileSync,readdirSync} from 'node:fs'
import {createRequire} from 'node:module'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {buildMini} from '../scripts/build-mini.mjs'

const root=mkdtempSync(join(tmpdir(),'study-mini-'))
const out=join(root,'release')
const settings={STUDY_PUBLIC_ORIGIN:'https://study.example.org',STUDY_WECHAT_APP_ID:'wx0123456789abcdef',STUDY_WECHAT_SECRET:'server-private'}
afterAll(()=>rmSync(root,{recursive:true,force:true}))

it('发布构建拒绝无效域名与 AppID，只带买家页面和公开配置',()=>{
  for(const origin of ['http://study.example.org','https://admin:pw@example.org','https://127.0.0.1','https://study.example.org/me','https://study.example.org?key=abc',
    'https://study-.example.org','https://'+'a'.repeat(64)+'.org','https://'+('a'.repeat(63)+'.').repeat(4)+'org'])
    expect(()=>buildMini(out,{...settings,STUDY_PUBLIC_ORIGIN:origin})).toThrow()
  expect(()=>buildMini(out,{...settings,STUDY_WECHAT_APP_ID:'touristappid'})).toThrow()
  buildMini(out,settings)
  const paths=readdirSync(out,{recursive:true}) as string[]
  const text=paths.filter(p=>/\.(js|json|wxss|wxml)$/.test(p)).map(p=>readFileSync(join(out,p),'utf8')).join('\n')
  expect(text).not.toMatch(/server-private|模拟购买|127\.0\.0\.1|\/owner\/|demo\.js|touristappid|devtools/)
  expect(text).toContain(settings.STUDY_WECHAT_APP_ID)
  expect(text).toContain(settings.STUDY_PUBLIC_ORIGIN)
  const app=JSON.parse(readFileSync(join(out,'app.json'),'utf8'))
  for(const page of app.pages){
    for(const ext of ['js','json','wxml'])expect(paths.map(p=>p.replaceAll('\\','/'))).toContain(page+'.'+ext)
  }
  expect(paths.some(p=>p.endsWith('.ts'))).toBe(false)
})

it.each(['store','detail'])('%s 页面连续进入时，延迟的旧请求不能覆盖新价格',async name=>{
  const folder=join(root,name)
  buildMini(folder,settings)
  const requests:any[]=[]
  let page:any
  vi.stubGlobal('wx',{getDeviceInfo:()=>({platform:'android'}),canIUse:()=>true,request:(opt:any)=>requests.push(opt)})
  vi.stubGlobal('Page',(p:any)=>{page=p;p.setData=(d:object)=>Object.assign(p.data,d)})
  try{
    createRequire(join(folder,'app.js'))('./pages/'+name+'/index.js')
    page.onLoad?.({id:'P'})
    const before=page.onShow(),after=page.onShow()
    const item={id:'P',kind:'project',title:'项目',tags:[],version:'1',versionId:'v',filename:'project.zip',bytes:500,
      environment:'JDK 17',license:'个人学习',purchasable:true}
    requests[1].success({statusCode:200,data:[{...item,priceFen:1290}]})
    await after
    requests[0].success({statusCode:200,data:[{...item,priceFen:990}]})
    await before
    expect((name==='store'?page.data.items[0]:page.data.item).price).toBe('12.90')
  }finally{vi.unstubAllGlobals()}
})

it.each(['search','tab'])('商店加载期间使用 %s，数据返回后立即显示筛选结果',async action=>{
  const folder=join(root,action)
  buildMini(folder,settings)
  vi.useFakeTimers()
  let page:any
  const item={id:'P',kind:'project',title:'项目',tags:['Java'],version:'1',versionId:'v',filename:'project.zip',bytes:500,
    environment:'JDK 17',license:'个人学习',priceFen:990}
  const request=(opt:any)=>setTimeout(()=>opt.success({statusCode:200,data:[item,{...item,id:'Q',kind:'other',tags:[]}]}),50)
  vi.stubGlobal('wx',{getDeviceInfo:()=>({platform:'android'}),request})
  vi.stubGlobal('Page',(p:any)=>{page=p;p.setData=(d:object)=>Object.assign(p.data,d)})
  try{
    createRequire(join(folder,'app.js'))('./pages/store/index.js')
    const loading=page.onShow()
    if(action==='search')page.search({detail:{value:'java'}})
    else page.tab({currentTarget:{dataset:{id:'project'}}})
    await vi.advanceTimersByTimeAsync(50)
    await loading
    expect(page.data.items.map((row:any)=>row.id)).toEqual(['P'])
    expect(page.data).toMatchObject({loading:false,query:action==='search'?'java':'',kind:action==='tab'?'project':'all'})
    await vi.advanceTimersByTimeAsync(250)
    expect(page.data.items.map((row:any)=>row.id)).toEqual(['P'])
  }finally{vi.useRealTimers();vi.unstubAllGlobals()}
})

it('商品说明较长时首页单次渲染仍小于 1 MB，进入详情能读取完整样例',async()=>{
  const folder=join(root,'large')
  buildMini(folder,settings)
  const long='文'.repeat(3750)
  const products=Array.from({length:14},(_,i)=>({
    id:'P'+i,title:'项目'+i,kind:'project',version:'1',versionId:'v'+i,priceFen:990,tags:['Java'],filename:'course.zip',bytes:500,
    audience:long,description:long,contents:long,preview:long,environment:long,license:long,contact:long,purchasable:false
  }))
  const navigateTo=vi.fn()
  let page:any
  const sizes:number[]=[]
  vi.stubGlobal('wx',{navigateTo,getDeviceInfo:()=>({platform:'android'}),request:(opt:any)=>opt.success({statusCode:200,data:products})})
  vi.stubGlobal('Page',(p:any)=>{page=p;p.setData=(d:object)=>{
    sizes.push(Buffer.byteLength(JSON.stringify(d)))
    Object.assign(p.data,d)
  }})
  try{
    const load=createRequire(join(folder,'app.js'))
    load('./pages/store/index.js')
    await page.onShow()
    expect(Math.max(...sizes)).toBeLessThan(1024*1024)
    expect(page.data.items).toHaveLength(14)
    expect(page.data.items[13]).toMatchObject({title:'项目13',keywords:'Java',price:'9.90',format:'ZIP',icon:'CodeXml'})
    page.open({currentTarget:{dataset:{id:page.data.items[13].id}}})
    expect(navigateTo).toHaveBeenCalledWith({url:'/pages/detail/index?id=P13'})
    load('./pages/detail/index.js')
    page.onLoad({id:'P13'})
    await page.onShow()
    expect(page.data.item.preview).toBe(long)
  }finally{vi.unstubAllGlobals()}
})

it.each([
  ['ios','8.0.67',false],['ios','8.0.68',true],['ios','8.0.100',true],['ios','8.1.0',true],
  ['ios',undefined,false],['ios','8.0.bad',false],['android',undefined,true]
] as const)('%s 微信 %s 按版本控制下单和续付，已购仍可下载',async(platform,version,allowed)=>{
  const folder=join(root,platform+'-'+version)
  buildMini(folder,settings)
  const item={id:'P',kind:'project',title:'项目',tags:[],version:'1',versionId:'v',filename:'project.zip',bytes:500,
    license:'个人学习',priceFen:990,purchasable:true}
  const order={id:'O',product:'P',versionId:'v',price:990,platform,state:'pending',readable:false}
  let page:any,created=false,hasOrder=false
  const request=(opt:any)=>{
    const ok=(data:unknown)=>opt.success({statusCode:200,data})
    if(opt.url.includes('/catalog?'))return ok([item])
    if(opt.url.endsWith('/wechat/login'))return ok({token:'access',expires:Date.now()+60000})
    if(opt.url.endsWith('/orders')&&opt.method==='POST'){created=true;return opt.fail()}
    if(opt.url.endsWith('/orders'))return ok(hasOrder?[order]:[])
    throw Error(opt.url)
  }
  vi.stubGlobal('wx',{request,getDeviceInfo:()=>({platform}),getAppBaseInfo:()=>({version}),canIUse:()=>true,
    showModal:(opt:any)=>opt.success({confirm:true}),login:(opt:any)=>opt.success({code:'login'})})
  vi.stubGlobal('Page',(p:any)=>{page=p;p.setData=(d:object)=>Object.assign(p.data,d)})
  try{
    const load=createRequire(join(folder,'app.js'))
    load('./pages/detail/index.js')
    page.onLoad({id:'P'})
    await page.onShow()
    const payable=page.data.payable
    await page.buy()
    hasOrder=true
    load('./pages/orders/index.js')
    await page.onShow()
    expect([payable,created,page.data.rows[0].resume]).toEqual([allowed,allowed,allowed])
    Object.assign(order,{state:'paid',readable:true})
    load('./pages/confirm/index.js')
    await page.onLoad({id:'O'})
    expect(page.data.order.id).toBe('O')
  }finally{vi.unstubAllGlobals()}
})

it('并发请求共用一次续期，重试仍过期时清除失效凭证',async()=>{
  const folder=join(root,'expired')
  buildMini(folder,settings)
  const client=createRequire(join(folder,'app.js'))('./client.js')
  let logins=0
  const tokens:string[]=[]
  const request=(opt:any)=>{
    if(opt.url.endsWith('/wechat/login'))return opt.success({statusCode:200,data:{token:'t'+(++logins),expires:Date.now()+60000}})
    tokens.push(opt.header.Authorization)
    if(opt.header.Authorization==='Bearer t3')return opt.success({statusCode:200,data:[]})
    opt.success({statusCode:401,data:{message:'登录过期'}})
  }
  vi.stubGlobal('wx',{request,login:(opt:any)=>opt.success({code:'login'})})
  try{
    const results=await Promise.allSettled([client.orders(),client.orders()])
    expect(results.map(r=>r.status)).toEqual(['rejected','rejected'])
    expect(logins).toBe(2)
    expect(client.signedIn()).toBe(false)
    await expect(client.orders()).resolves.toEqual([])
    expect(tokens).toEqual(['Bearer t1','Bearer t1','Bearer t2','Bearer t2','Bearer t3'])
  }finally{vi.unstubAllGlobals()}
})

it('服务端建单后断网，重新进入先查旧单，确认关闭后恢复购买',async()=>{
  const folder=join(root,'interrupted')
  buildMini(folder,settings)
  const item={id:'P',kind:'project',title:'项目',tags:[],version:'1',versionId:'v',filename:'project.zip',bytes:500,
    license:'个人学习',priceFen:990,purchasable:true}
  const row={id:'O4',product:'P',versionId:'v',platform:'android',state:'pending',readable:false,price:990}
  let created=false,page:any
  const request=(opt:any)=>{
    const ok=(data:unknown)=>opt.success({statusCode:200,data})
    if(opt.url.includes('/catalog?'))return ok([item])
    if(opt.url.endsWith('/wechat/login'))return ok({token:'access',expires:Date.now()+60000})
    if(opt.url.endsWith('/orders')&&opt.method==='POST'){created=true;return opt.fail()}
    if(opt.url.endsWith('/orders'))return ok(created?[row]:[])
    if(opt.url.endsWith('/O4/sync'))return ok({ok:true})
    throw Error(opt.url)
  }
  vi.stubGlobal('wx',{request,getDeviceInfo:()=>({platform:'android'}),login:(opt:any)=>opt.success({code:'login'}),
    showModal:(opt:any)=>opt.success({confirm:true}),canIUse:()=>true})
  vi.stubGlobal('Page',(p:any)=>{page=p;p.setData=(d:object)=>Object.assign(p.data,d)})
  try{
    createRequire(join(folder,'app.js'))('./pages/detail/index.js')
    page.onLoad({id:'P'})
    await page.onShow()
    await page.buy()
    expect(created).toBe(true)
    expect(page.data.payable).toBe(false)
    await page.onShow()
    expect(page.data.error).toContain('O4')
    expect(page.data.payable).toBe(false)
    row.state='closed'
    await page.onShow()
    expect(page.data.payable).toBe(true)
  }finally{vi.unstubAllGlobals()}
})

it('发布包访客浏览，支付结果只触发查单，过期重登，买家单次授权',async()=>{
  vi.useFakeTimers()
  const folder=join(root,'flow')
  buildMini(folder,settings)
  let page:any
  const open=(name:string)=>{
    createRequire(join(folder,'app.js'))('./pages/'+name+'/index.js')
    return page
  }
  const catalog={id:'course',versionId:'v',kind:'project',version:'1.0',title:'项目',tags:['Java'],priceFen:990,bytes:500,
    filename:'demo.zip',purchasable:true,license:'个人学习',description:'资料',audience:'学生',contact:'店主',contents:'ZIP',environment:'IDE',preview:'示例'}
  const order={id:'O1',product:'course',version:'1.0',title:'项目',filename:'demo.zip',price:990,state:'pending',readable:false,license:'个人学习',platform:'android',contact:'店主'}
  const payment={mode:'short_series_goods',paySig:'a',signature:'b',signData:'{"goodsPrice":990}'}
  let logins=0,syncs=0,paid=false,created=false,offline=false,deliveryFailed=false
  const requests:any[]=[]
  const request=(opt:any)=>{
    requests.push(opt)
    const path=opt.url.slice(settings.STUDY_PUBLIC_ORIGIN.length)
    const ok=(data:unknown)=>opt.success({statusCode:200,data})
    if(path==='/catalog?platform=android')return ok([catalog])
    if(path==='/wechat/login')return ok({token:'token'+(++logins),expires:Date.now()+60000})
    if(logins===1)return opt.success({statusCode:401,data:{message:'过期'}})
    if(path==='/me/orders'&&opt.method==='POST'){created=true;return ok({id:order.id,payment})}
    if(path==='/me/orders')return offline?opt.fail():ok(!created?[]:[paid?{...order,state:'paid',readable:true}:order])
    if(path==='/me/orders/O1/sync'){
      syncs++
      if(deliveryFailed){
        paid=true
        return opt.success({statusCode:503,data:{message:'发货回执待重试'}})
      }
      return ok({ok:true})
    }
    if(path.endsWith('/confirm')){
      if(path.includes('b'.repeat(32)))return opt.success({statusCode:403,data:{message:'二维码已过期'}})
      return ok({ok:true})
    }
    throw Error(path)
  }
  const scanCode=vi.fn(),pay=vi.fn((opt:any)=>opt.success({}))
  vi.stubGlobal('wx',{request,getDeviceInfo:()=>({platform:'android'}),login:(opt:any)=>opt.success({code:'single'}),
    showModal:(opt:any)=>opt.success({confirm:true}),showToast:vi.fn(),canIUse:()=>true,requestVirtualPayment:pay,scanCode,switchTab:vi.fn()})
  vi.stubGlobal('Page',(p:any)=>{page=p;p.setData=(d:object)=>Object.assign(p.data,d)})
  try{
    const detail=open('detail')
    detail.onLoad({id:'course'})
    await detail.onShow()
    expect(logins).toBe(0)
    expect(detail.data.item.price).toBe('9.90')
    detail.data.item.purchasable=false
    await detail.buy()
    expect(pay).not.toHaveBeenCalled()
    await detail.onShow()
    const buying=detail.buy()
    await vi.advanceTimersByTimeAsync(12000)
    await buying
    expect(pay).toHaveBeenCalledTimes(1)
    expect(pay.mock.calls[0][0]).toMatchObject(payment)
    expect(requests.filter(r=>r.method==='POST'&&r.url.endsWith('/me/orders')).at(-1)).toMatchObject({
      data:{product:'course',versionId:'v',platform:'android',price:990},header:{Authorization:'Bearer token2'}})
    expect(syncs).toBeGreaterThan(1)
    expect(detail.data.owned).toBeFalsy()
    expect(detail.data.payable).toBe(false)
    const checked=syncs
    await detail.onShow()
    expect(syncs).toBeGreaterThan(checked)
    expect(detail.data.payable).toBe(false)
    expect(detail.data.error).toContain('O1')
    const another=detail.buy()
    await vi.advanceTimersByTimeAsync(12000)
    await another
    expect(pay).toHaveBeenCalledTimes(1)
    const library=open('library')
    await library.onShow()
    expect(library.data.pending).toBe(true)
    offline=true
    await library.onShow()
    expect(library.data.error).toBeTruthy()
    expect(library.data.pending).toBe(false)
    offline=false
    deliveryFailed=true
    await library.onShow()
    expect(library.data.items[0].id).toBe('O1')
    expect(library.data.error).toBe('')
    const confirm=open('confirm')
    await confirm.onLoad({id:'O1'})
    confirm.scan()
    scanCode.mock.calls[0][0].success({result:'https://other.example.org'})
    expect(confirm.data.session).toBe('')
    const scan=(key:string)=>{
      confirm.scan()
      scanCode.mock.calls.at(-1)![0].success({result:'zhizhan:'+key.repeat(32)})
    }
    const submit=(code:string)=>confirm.authorize({detail:{value:{code}}})
    const approvals=()=>requests.filter(r=>r.url.endsWith('/confirm'))
    scan('c')
    confirm.cancel()
    await submit('0012')
    scan('b')
    await submit('12')
    expect(approvals()).toHaveLength(0)
    await submit('0012')
    expect(confirm.data.session).toBe('')
    expect(confirm.data.done).toBe(false)
    expect(confirm.data.error).toContain('过期')
    scan('a')
    await Promise.all([submit('0012'),submit('0012')])
    expect(approvals()).toHaveLength(2)
    expect(confirm.data.done).toBe(true)
    expect(requests.at(-1)).toMatchObject({url:settings.STUDY_PUBLIC_ORIGIN+'/me/downloads/'+'a'.repeat(32)+'/confirm',data:{order:'O1',code:'0012'}})
    expect(confirm.data.session).toBe('')
  }finally{vi.useRealTimers();vi.unstubAllGlobals()}
})

it('商品列表失败时仍可核对未决订单和售后，关闭前不提示可以重新购买',async()=>{
  const folder=join(root,'support')
  buildMini(folder,settings)
  const row={id:'O2',product:'store',version:'1',versionId:'v',title:'文档',filename:'文档.pdf',price:1500,
    state:'pending',readable:false,license:'个人学习',platform:'android',contact:'联系店主'}
  const post=vi.fn()
  let offline=false
  const request=(opt:any)=>{
    if(offline)return opt.fail()
    const reply=(data:unknown)=>opt.success({statusCode:200,data})
    if(opt.url.endsWith('/wechat/login'))return reply({token:'access',expires:Date.now()+60000})
    if(opt.url.endsWith('/orders'))return reply([row])
    if(opt.url.endsWith('/cancel')){
      post(opt.url)
      row.state='closing'
      return reply({ok:true})
    }
    opt.fail()
  }
  let page:any
  vi.stubGlobal('wx',{request,getDeviceInfo:()=>({platform:'android'}),login:(opt:any)=>opt.success({code:'login'}),
    showModal:(opt:any)=>opt.success({confirm:true}),canIUse:()=>true})
  vi.stubGlobal('Page',(p:any)=>{page=p;p.setData=(d:object)=>Object.assign(p.data,d)})
  try{
    createRequire(join(folder,'app.js'))('./pages/orders/index.js')
    await page.onShow()
    expect(page.data.rows[0]).toMatchObject({contact:'联系店主',resume:false})
    expect(page.data.error).toBeTruthy()
    await page.action({currentTarget:{dataset:{id:'O2',action:'cancel'}}})
    expect(post).toHaveBeenCalledOnce()
    expect(page.data.rows[0]).toMatchObject({state:'closing',resume:false})
    offline=true
    await page.onShow()
    expect(page.data.error).toBeTruthy()
    expect(page.data.rows).toEqual([])
  }finally{vi.unstubAllGlobals()}
})

it('续付保留原订单金额和版本，直接复用订单，微信回调失败仍按服务端结果刷新',async()=>{
  const folder=join(root,'resume')
  buildMini(folder,settings)
  const row={id:'O3',product:'book',version:'1',versionId:'v',title:'文档',filename:'文档.pdf',price:1600,
    state:'pending',readable:false,license:'个人学习',platform:'android',contact:'店主'}
  const item={id:'book',versionId:'v',tags:[],title:row.title,version:'1',priceFen:1800,purchasable:true,filename:row.filename,kind:'interview'}
  const calls:string[]=[]
  const request=(opt:any)=>{
    const reply=(data:unknown)=>opt.success({statusCode:200,data})
    if(opt.url.endsWith('/wechat/login'))return reply({token:'access',expires:Date.now()+60000})
    if(opt.url.includes('/catalog?'))return reply([item])
    if(opt.url.endsWith('/orders')&&opt.method==='GET')return reply([row])
    if(opt.url.endsWith('/orders')){
      calls.push('checkout')
      expect(opt.data).toEqual({product:'book',versionId:'v',price:1600,platform:'android',orderId:'O3'})
      return reply({id:row.id,payment:{mode:'short_series_goods',signData:'{}'}})
    }
    if(opt.url.endsWith('/sync')){
      calls.push('sync')
      row.state='paid'
      row.readable=true
      return opt.success({statusCode:503,data:{message:'发货回执待重试'}})
    }
    opt.fail()
  }
  let page:any
  vi.stubGlobal('wx',{request,getDeviceInfo:()=>({platform:'android'}),login:(opt:any)=>opt.success({code:'login'}),
    showModal:(opt:any)=>opt.success({confirm:true}),canIUse:()=>true,
    requestVirtualPayment:(opt:any)=>{calls.push('pay');opt.fail({})}})
  vi.stubGlobal('Page',(p:any)=>{page=p;p.setData=(d:object)=>Object.assign(p.data,d)})
  try{
    createRequire(join(folder,'app.js'))('./pages/orders/index.js')
    const resume=()=>page.action({currentTarget:{dataset:{id:'O3',action:'resume'}}})
    await page.onShow()
    expect(page.data.rows[0].resume).toBe(true)
    item.versionId='next'
    await page.onShow()
    expect(page.data.rows[0].resume).toBe(false)
    await resume()
    expect(calls).toEqual([])
    item.versionId='v'
    await page.onShow()
    expect(page.data.rows[0].resume).toBe(true)
    await resume()
    expect(calls).toEqual(['checkout','pay','sync'])
    expect(page.data.rows[0]).toMatchObject({state:'paid',readable:true,resume:false})
    expect(page.data.error).toBe('')
  }finally{vi.unstubAllGlobals()}
})
