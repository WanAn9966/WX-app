import {afterAll,afterEach,expect,it,vi} from 'vitest'
import {mkdtempSync,rmSync} from 'node:fs'
import {createRequire} from 'node:module'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {buildMini} from '../scripts/build-mini.mjs'

const root=mkdtempSync(join(tmpdir(),'study-fulfillment-'))
const origin='https://study.example.org'
const order={id:'O1',product:'book',version:'1',versionId:'v1',title:'文档',filename:'文档.pdf',price:1600,
  state:'paid',readable:true,license:'个人学习',platform:'android',contact:'店主',reason:null,created:'2026-01-01'}
afterAll(()=>rmSync(root,{recursive:true,force:true}))
afterEach(()=>vi.unstubAllGlobals())

function open(name:string,rows:object[],wx:object={}){
  const folder=join(mkdtempSync(join(root,'build-')),'mini')
  buildMini(folder,{STUDY_PUBLIC_ORIGIN:origin,STUDY_WECHAT_APP_ID:'wx0123456789abcdef'})
  const confirmations:object[]=[]
  vi.stubGlobal('wx',{login:(opt:any)=>opt.success({code:'login'}),request:(opt:any)=>{
    const ok=(data:object)=>opt.success({statusCode:200,data})
    if(opt.url.endsWith('/wechat/login'))return ok({token:'access',expires:Date.now()+60000})
    if(opt.url.endsWith('/me/orders'))return ok(rows)
    if(opt.url.endsWith('/sync'))return ok({ok:true})
    if(opt.url.endsWith('/confirm')){
      confirmations.push(opt.data)
      return ok({ok:true})
    }
    throw Error(opt.url)
  },...wx})
  let page:any
  vi.stubGlobal('Page',(p:any)=>{page=p;p.setData=(d:object)=>Object.assign(p.data,d)})
  createRequire(join(folder,'app.js'))('./pages/'+name+'/index.js')
  return {page,confirmations}
}

it('退款中的可读原件保留下载入口，停发订单另行提示，不误报待支付',async()=>{
  const {page}=open('library',[{...order,state:'refunding'},{...order,id:'O2',state:'support',readable:false,reason:'授权需复核'}])
  await page.onShow()
  expect(page.data.items.map((item:any)=>item.id)).toEqual(['O1'])
  expect(page.data).toMatchObject({pending:false,support:true})
})

it('复制单号失败时保留当前订单的手动复制提示，成功重试后更新反馈',async()=>{
  let fail=true
  const {page}=open('orders',[order,{...order,id:'O2'}],{setClipboardData:(opt:any)=>{
    expect(opt.data).toBe('O2')
    fail?opt.fail?.():opt.success?.()
  }})
  await page.onShow()
  const copy=()=>page.action({currentTarget:{dataset:{id:'O2',action:'copy'}}})
  await copy()
  expect(page.data).toMatchObject({copyId:'O2',copyFailed:true})
  fail=false
  await copy()
  expect(page.data).toMatchObject({copyId:'O2',copyFailed:false})
})

it('核对后网络中断时保留售后信息并暂停续付，重新进入则不沿用旧数据',async()=>{
  let offline=false
  const {page}=open('orders',[],{getDeviceInfo:()=>({platform:'android'}),canIUse:()=>true,request:(opt:any)=>{
    const ok=(data:object)=>opt.success({statusCode:200,data})
    if(opt.url.endsWith('/wechat/login'))return ok({token:'access',expires:Date.now()+60000})
    if(opt.url.endsWith('/sync')){offline=true;return ok({ok:true})}
    if(offline)return opt.fail()
    if(opt.url.endsWith('/me/orders'))return ok([{...order,state:'pending',readable:false}])
    if(opt.url.includes('/catalog?'))return ok([{id:'book',versionId:'v1',tags:[],kind:'other',filename:'文档.pdf',priceFen:1600,purchasable:true}])
    throw Error(opt.url)
  }})
  await page.onShow()
  expect(page.data.rows[0].resume).toBe(true)
  await page.action({currentTarget:{dataset:{id:'O1',action:'sync'}}})
  expect(page.data.rows[0]).toMatchObject({id:'O1',contact:'店主',resume:false})
  expect(page.data.error).toContain('未更新')
  expect(page.data.error.match(/连接失败/g)).toHaveLength(1)
  await page.onShow()
  expect(page.data.rows).toEqual([])
})

it('缺少订单号时不发起登录和授权',async()=>{
  const login=vi.fn((opt:any)=>opt.fail())
  const {page}=open('confirm',[],{login})
  await page.onLoad({})
  expect(page.data.error).toContain('订单号')
  expect(login).not.toHaveBeenCalled()
})

it('旧单失去权限时显示原件原因，不能发起扫码',async()=>{
  const scanCode=vi.fn()
  const {page}=open('confirm',[{...order,state:'support',readable:false,reason:'原件待核实'}],{scanCode})
  await page.onLoad({id:'O1'})
  expect(page.data.error).toContain('原件待核实')
  page.scan()
  expect(scanCode).not.toHaveBeenCalled()
})

it('扫码中途停发时重新核对权限，避免陷入重复扫码',async()=>{
  let revoked=false
  const scanCode=vi.fn((opt:any)=>opt.success({result:'zhizhan:'+'a'.repeat(32)}))
  const {page}=open('confirm',[],{scanCode,request:(opt:any)=>{
    const ok=(data:object)=>opt.success({statusCode:200,data})
    if(opt.url.endsWith('/wechat/login'))return ok({token:'access',expires:Date.now()+60000})
    if(opt.url.endsWith('/me/orders'))return ok([revoked?{...order,readable:false,state:'support',reason:'文件授权已撤回'}:order])
    if(opt.url.endsWith('/confirm'))return opt.success({statusCode:403,data:{message:'请求已失效'}})
    throw Error(opt.url)
  }})
  await page.onLoad({id:'O1'})
  page.scan()
  revoked=true
  await page.authorize({detail:{value:{code:'0012'}}})
  expect(page.data).toMatchObject({session:'',order:null,error:'文件授权已撤回'})
  page.scan()
  expect(scanCode).toHaveBeenCalledTimes(1)
})

it.each(['orders','library'])('%s 再次显示时不让失效请求覆盖新的退款结果',async name=>{
  const pending:((rows:object[])=>void)[]=[]
  const {page}=open(name,[],{request:(opt:any)=>{
    const ok=(data:object)=>opt.success({statusCode:200,data})
    if(opt.url.endsWith('/wechat/login'))return ok({token:'access',expires:Date.now()+60000})
    if(opt.url.endsWith('/me/orders'))return pending.push(ok)
    throw Error(opt.url)
  }})
  const earlier=page.onShow()
  await vi.waitFor(()=>expect(pending).toHaveLength(1))
  const later=page.onShow()
  await vi.waitFor(()=>expect(pending).toHaveLength(2))
  pending[1]([{...order,readable:false,state:'refunded'}])
  await later
  pending[0]([order])
  await earlier
  if(name==='orders')expect(page.data.rows[0].state).toBe('refunded')
  else expect(page.data.items).toHaveLength(0)
  expect(page.data.busy).toBe(false)
})

it('网址复制失败仍可重试，反馈不覆盖扫码异常',async()=>{
  const {page}=open('confirm',[order],{setClipboardData:(opt:any)=>{
    expect(opt.data).toBe(origin+'/?pickup')
    opt.fail?.()
  },scanCode:(opt:any)=>opt.success({result:'invalid'})})
  await page.onLoad({id:'O1'})
  page.scan()
  page.copy()
  expect(page.data.error).toContain('二维码')
  expect(page.data.copyState).toBe('failed')
})

it('校验码不完整时保留扫码结果，修正输入后清除旧错误',async()=>{
  const {page,confirmations}=open('confirm',[order],{scanCode:(opt:any)=>opt.success({result:'zhizhan:'+'a'.repeat(32)})})
  await page.onLoad({id:'O1'})
  page.scan()
  await page.authorize({detail:{value:{code:'012'}}})
  expect(page.data.error).toContain('四位')
  page.editCode({detail:{value:'0123'}})
  expect(page.data).toMatchObject({error:'',session:'a'.repeat(32)})
  expect(confirmations).toEqual([])
})

it('授权中拒绝取消，授权后拒绝再次扫码提交，保留四位码的前导零',async()=>{
  const {page,confirmations}=open('confirm',[order],{scanCode:(opt:any)=>opt.success({result:'zhizhan:'+'a'.repeat(32)})})
  await page.onLoad({id:'O1'})
  const submit=()=>page.authorize({detail:{value:{code:'0012'}}})
  page.scan()
  const pending=submit()
  page.cancel()
  expect.soft(page.data.session).toBe('a'.repeat(32))
  await pending
  expect(page.data.done).toBe(true)
  page.scan()
  await submit()
  expect(confirmations).toEqual([{order:'O1',code:'0012'}])
})
