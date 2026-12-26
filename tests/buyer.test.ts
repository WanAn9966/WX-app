import {it,expect,vi} from 'vitest'

it('开发者工具连接临时买家，扫码确认只提交订单号和校验码',async()=>{
  let page:any
  vi.stubGlobal('Page',(p:any)=>{page=p;p.setData=(d:object)=>Object.assign(p.data,d)})
  let platform='ios'
  const request=vi.fn()
  const scanCode=vi.fn()
  vi.stubGlobal('wx',{getDeviceInfo:()=>({platform}),request,scanCode})
  await import('../mini/pages/buyer/index')
  page.connect({detail:{value:{key:'3218:'+'a'.repeat(32)}}})
  expect(request).not.toHaveBeenCalled()
  platform='devtools'
  page.connect({detail:{value:{key:'3218:'+'a'.repeat(32)}}})
  const first=request.mock.calls[0][0]
  expect(first.url).toBe('http://127.0.0.1:3218/me/orders')
  first.success({statusCode:200,data:[{id:'o',title:'源码',version:'1',filename:'src.zip',price:990,state:'paid',readable:true}]})
  page.choose({currentTarget:{dataset:{id:'o'}}})
  page.scan()
  scanCode.mock.calls[0][0].success({result:'https://example.org'})
  expect(page.data.session).toBe('')
  page.scan()
  scanCode.mock.calls[1][0].success({result:'zhizhan:'+'f'.repeat(32)})
  page.authorize({detail:{value:{session:page.data.session,code:'0012'}}})
  const sent=request.mock.calls[1][0]
  expect(sent.url).toBe(first.url.replace('orders','downloads/'+'f'.repeat(32)+'/confirm'))
  expect(sent.data).toEqual({order:'o',code:'0012'})
  sent.success({statusCode:200,data:{ok:true}})
  expect(page.data.chosen).toBeNull()
  page.disconnect()
  expect(page.data.rows).toEqual([])
  vi.unstubAllGlobals()
})
