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
  for(const origin of ['http://study.example.org','https://admin:pw@example.org','https://127.0.0.1','https://study.example.org/me','https://study.example.org?key=abc'])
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
  let logins=0,syncs=0,paid=false,created=false
  const requests:any[]=[]
  const request=(opt:any)=>{
    requests.push(opt)
    const path=opt.url.slice(settings.STUDY_PUBLIC_ORIGIN.length)
    const ok=(data:unknown)=>opt.success({statusCode:200,data})
    if(path==='/catalog?platform=android')return ok([catalog])
    if(path==='/wechat/login')return ok({token:'token'+(++logins),expires:Date.now()+60000})
    if(logins===1)return opt.success({statusCode:401,data:{message:'过期'}})
    if(path==='/me/orders'&&opt.method==='POST'){created=true;return ok({id:order.id,payment})}
    if(path==='/me/orders')return ok(!created?[]:[paid?{...order,state:'paid',readable:true}:order])
    if(path==='/me/orders/O1/sync'){syncs++;return ok({ok:true})}
    if(path.endsWith('/confirm'))return ok({ok:true})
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
    detail.data.item.purchasable=true
    const buying=detail.buy()
    await vi.advanceTimersByTimeAsync(12000)
    await buying
    expect(pay).toHaveBeenCalledTimes(1)
    expect(pay.mock.calls[0][0]).toMatchObject(payment)
    expect(requests.filter(r=>r.method==='POST'&&r.url.endsWith('/me/orders')).at(-1)).toMatchObject({
      data:{product:'course',versionId:'v',platform:'android',price:990},header:{Authorization:'Bearer token2'}})
    expect(syncs).toBeGreaterThan(1)
    expect(detail.data.owned).toBeFalsy()
    const another=detail.buy()
    await vi.advanceTimersByTimeAsync(12000)
    await another
    expect(pay).toHaveBeenCalledTimes(1)
    paid=true
    const library=open('library')
    await library.onShow()
    expect(library.data.items[0].id).toBe('O1')
    const confirm=open('confirm')
    await confirm.onLoad({id:'O1'})
    confirm.scan()
    scanCode.mock.calls[0][0].success({result:'https://other.example.org'})
    expect(confirm.data.session).toBe('')
    confirm.scan()
    scanCode.mock.calls[1][0].success({result:'zhizhan:'+'a'.repeat(32)})
    await confirm.authorize({detail:{value:{code:'0012'}}})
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
  const request=(opt:any)=>{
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
