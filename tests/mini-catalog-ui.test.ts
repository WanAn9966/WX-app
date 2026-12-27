import {afterAll,afterEach,expect,it,vi} from 'vitest'
import {mkdtempSync,rmSync} from 'node:fs'
import {createRequire} from 'node:module'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {buildMini} from '../scripts/build-mini.mjs'

const root=mkdtempSync(join(tmpdir(),'study-catalog-'))
afterAll(()=>rmSync(root,{recursive:true,force:true}))
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals()})

const project={id:'P',kind:'project',title:'库存项目',tags:['Java'],version:'2',versionId:'v2',
  filename:'inventory.zip',bytes:1600000,priceFen:1990,purchasable:true,
  environment:'JDK 17、MySQL 8，不含短信服务',license:'仅限个人学习，不可转售'}
const guide={...project,id:'G',kind:'other',title:'部署手册',tags:['Linux'],filename:'部署手册.pdf',
  environment:'PDF 阅读器',license:'允许内部培训'}

function host(name:string,products:typeof project[],orders:object[]=[]){
  const folder=join(root,name)
  buildMini(folder,{STUDY_PUBLIC_ORIGIN:'https://study.example.org',STUDY_WECHAT_APP_ID:'wx0123456789abcdef'})
  const load=createRequire(join(folder,'app.js'))
  const navigateTo=vi.fn()
  vi.stubGlobal('wx',{navigateTo,getDeviceInfo:()=>({platform:'android'}),canIUse:()=>true,
    login:(opt:any)=>opt.success({code:'login'}),
    request:(opt:any)=>{
      const reply=(data:unknown)=>opt.success({statusCode:200,data})
      if(opt.url.includes('/catalog?'))return reply(products)
      if(opt.url.endsWith('/wechat/login'))return reply({token:'access',expires:Date.now()+60000})
      if(opt.url.endsWith('/me/orders')&&opt.method==='GET')return reply(orders)
      throw Error(opt.url)
    }})
  let page:any
  vi.stubGlobal('Page',(p:any)=>{page=p;p.setData=(d:object)=>Object.assign(p.data,d)})
  return {navigateTo,client:load('./client.js'),open:(pageName:string)=>{
    load('./pages/'+pageName+'/index.js')
    return page
  }}
}

it('搜索、切换分类和清除筛选立即更新同一批资料，无需等待动画',async()=>{
  const store=host('filter',[project,guide]).open('store')
  await store.onShow()
  vi.useFakeTimers()
  const ids=()=>store.data.items.map((item:any)=>item.id)
  store.search({detail:{value:' java '}})
  expect(ids()).toEqual(['P'])
  store.tab({currentTarget:{dataset:{id:'other'}}})
  expect(ids()).toEqual([])
  store.clear()
  expect(ids()).toEqual(['P','G'])
  expect(vi.getTimerCount()).toBe(0)
})

it('资料行按原件展示格式、大小、使用环境和许可，不从分类或标签推断',async()=>{
  const store=host('sources',[project,guide]).open('store')
  await store.onShow()
  expect(store.data.items).toMatchObject([
    {format:'ZIP',size:'1.6 MB',environment:'JDK 17、MySQL 8，不含短信服务',license:'仅限个人学习，不可转售'},
    {format:'PDF',size:'1.6 MB',environment:'PDF 阅读器',license:'允许内部培训'}
  ])
})

it('长说明只在商店截取，详情保留完整的许可、环境和原件名',async()=>{
  const long={...guide,environment:'依赖'.repeat(1800),license:'限制'.repeat(1800),filename:'文档'.repeat(45)+'.pdf'}
  const {open}=host('length',[long])
  const store=open('store')
  await store.onShow()
  expect(store.data.items[0].environment).toMatch(/^依赖.{1,60}…$/)
  expect(store.data.items[0].license).toMatch(/^限制.{1,60}…$/)
  const detail=open('detail')
  detail.onLoad({id:'G'})
  await detail.onShow()
  expect(detail.data.item).toMatchObject(long)
})

it('换版后展示旧单实际金额和原件，取件仍指向旧单',async()=>{
  const order={id:'O1',product:'P',version:'1',versionId:'v1',filename:'inventory-old.zip',price:990,
    state:'paid',readable:true,license:'旧版许可'}
  const {client,open,navigateTo}=host('owned',[project],[order])
  await client.orders()
  const detail=open('detail')
  detail.onLoad({id:'P'})
  await detail.onShow()
  expect(detail.data.payable).toBe(false)
  expect(detail.data.item).toMatchObject({price:'19.90',version:'2'})
  expect(detail.data.owned).toMatchObject({...order,amount:'9.90'})
  detail.download()
  expect(navigateTo).toHaveBeenCalledWith({url:'/pages/confirm/index?id=O1'})
})

it('旧单原件待核实时说明原版本和原因，不误报为停发或引导再次购买',async()=>{
  const order={id:'O1',product:'P',version:'1',versionId:'v1',state:'support',readable:false,reason:'原件待核实，请联系店主'}
  const {client,open}=host('verify',[project],[order])
  await client.orders()
  const detail=open('detail')
  detail.onLoad({id:'P'})
  await detail.onShow()
  expect(detail.data.payable).toBe(false)
  expect(detail.data.error).toContain(order.reason)
  expect(detail.data.error).toContain('v1')
  expect(detail.data.error).not.toContain('已停发')
})
