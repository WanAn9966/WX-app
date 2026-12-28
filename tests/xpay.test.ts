import {it,expect,vi,afterEach} from 'vitest'
import type {Order} from '../api/src/orders'
import {configuredXpay} from '../api/src/xpay'

const config={
  STUDY_WECHAT_APP_ID:'test-app',STUDY_WECHAT_SECRET:'test-secret',
  STUDY_XPAY_OFFER_ID:'offer',STUDY_XPAY_APP_KEY:'app-key',STUDY_XPAY_ENV:'1',
  STUDY_XPAY_PRODUCTS:'{"book":"goods01"}'
}
const order:Order={
  id:'97af0232-8c57-4086-93d0-3fb28016e1af',product:'book',buyer:'alice',
  platform:'android',goods_id:'goods01',price:2990,trade:null,state:'pending',version_id:'version-1',license:'仅供学习'
}
const remote={
  order_id:'97af02328c57408693d03fb28016e1af',wx_order_id:'midas-1',
  order_type:0,env_type:2,status:2,order_fee:2990,paid_fee:2990,left_fee:2990
}
const paid:Order={...order,trade:remote.wx_order_id,state:'paid'}
function mockWechat(...replies:unknown[]){
  const http=vi.fn(async(_url:string,_options:RequestInit)=>{
    const reply=replies.shift()
    if(reply===undefined)throw Error('unexpected request')
    return Response.json(reply)
  })
  vi.stubGlobal('fetch',http)
  return http
}
const token={access_token:'test-token',expires_in:7200}
const ok=(overrides={})=>({errcode:0,order:{...remote,...overrides}})
afterEach(()=>vi.unstubAllGlobals())

it('无支付配置保持关闭，缺失或非法配置不启动，未映射项目和沙箱苹果单不能签名',async()=>{
  expect(configuredXpay({STUDY_WECHAT_APP_ID:'wx'})).toBeUndefined()
  for(const change of [{STUDY_XPAY_APP_KEY:''},{STUDY_XPAY_ENV:'test'},{STUDY_XPAY_PRODUCTS:'[]'}])
    expect(()=>configuredXpay({...config,...change})).toThrow()
  const gateway=configuredXpay(config)!
  expect(gateway.supports?.('book','android',2990)).toBe(true)
  for(const change of [{platform:'ios' as const},{product:'toString'},{price:0},{state:'closed' as const}])
    await expect(gateway.sign({...order,...change},'session-key')).rejects.toThrow()
  await expect(gateway.sign(order,'')).rejects.toThrow()
})
it('道具直购签名绑定 UUID、订单价和登录态，不发送凭据',async()=>{
  const http=mockWechat()
  const result=await configuredXpay(config)!.sign(order,'session-key')
  expect(result).toEqual({
    mode:'short_series_goods',
    signData:'{"offerId":"offer","buyQuantity":1,"env":1,"currencyType":"CNY","productId":"goods01","goodsPrice":2990,"outTradeNo":"97af02328c57408693d03fb28016e1af","attach":"version-1"}',
    paySig:'0347bfe6a2ddbc6b0e1b2fc74ba04dc88f3c65de297b33a88785cb9fc77d3c5a',
    signature:'45d1ba25ac7207da3d9f86a20d3b045ad6ba4c8bfc42d7a5f33d53ba7b08fc1c'
  })
  expect(http).not.toHaveBeenCalled()
})
it('服务端查单签名使用原始请求体，支付已落库后才通知发货，已发货不重报',async()=>{
  const gateway=configuredXpay(config)!
  const http=mockWechat(token,ok(),{errcode:0},ok({status:4}))
  const event=await gateway.lookup(order)
  expect(event).toMatchObject({kind:'paid',orderId:order.id,transaction:'midas-1',price:2990,buyer:'alice'})
  const [url,options]=http.mock.calls[1]
  expect(new URL(url).pathname).toBe('/xpay/query_order')
  expect(new URL(url).searchParams.get('pay_sig')).toBe('923775a308f6ba5a7e4147286158cbebec542fec835685a59816179b3877bfc3')
  expect(options.body).toBe('{"openid":"alice","env":1,"order_id":"97af02328c57408693d03fb28016e1af"}')
  await gateway.delivered!(order)
  expect(http).toHaveBeenCalledTimes(2)
  await gateway.delivered!(paid)
  expect(http.mock.calls[2][0]).toBe('https://api.weixin.qq.com/xpay/notify_provide_goods?access_token=test-token')
  expect(JSON.parse(String(http.mock.calls[2][1].body))).toEqual({env:1,order_id:remote.order_id})
  await gateway.lookup(paid)
  await gateway.delivered!(paid)
  expect(http).toHaveBeenCalledTimes(4)
})
it('金额、平台、环境、商品、数量、付款人或单号不一致均拒绝，平台报错不得关闭或发货',async()=>{
  const gateway=configuredXpay(config)!
  const invalid=[{order_fee:1},{paid_fee:1},{real_price:1},{openid:'bob'},{order_type:7},{env_type:1},
    {wx_order_id:''},{order_id:'other'},{product_id:'other'},{quantity:2},{left_fee:50},{status:'2'}]
  mockWechat(token,...invalid.map(ok),{errcode:268490001,order:remote})
  for(let i=0;i<=invalid.length;i++)await expect(gateway.lookup(order)).rejects.toThrow()
})
it('仅确认关单和退款终态，处理中及部分退款不冒充全额退款',async()=>{
  const gateway=configuredXpay(config)!
  mockWechat(token,...[0,3,6,5,7,8,8].map((status,i)=>ok({status,paid_fee:status===6?0:2990,left_fee:i===6?0:2990})))
  for(let i=0;i<2;i++)expect(await gateway.lookup(order)).toBeNull()
  expect(await gateway.lookup(order)).toMatchObject({kind:'closed'})
  expect(await gateway.lookup(paid)).toMatchObject({kind:'refunding'})
  expect(await gateway.lookup({...paid,state:'refunding'})).toMatchObject({kind:'refund_failed'})
  expect(await gateway.lookup(paid)).toBe('review')
  expect(await gateway.lookup(paid)).toMatchObject({kind:'refunded',transaction:'midas-1'})
})

it('已核实交易在部分退款或剩余金额不明时转复核，只有明确剩余零分才能撤权',async()=>{
  const gateway=configuredXpay(config)!
  const refunding={...paid,state:'refunding' as const}
  mockWechat(token,...[400,undefined,'0',0].map(left_fee=>ok({status:8,left_fee})))
  expect(await gateway.lookup(paid)).toBe('review')
  expect(await gateway.lookup(refunding)).toBe('review')
  expect(await gateway.lookup(refunding)).toBe('review')
  expect(await gateway.lookup(refunding)).toMatchObject({kind:'refunded',transaction:'midas-1'})
})

it('凭证失效后重新查单会换取新凭证，补报发货失败保留重试机会',async()=>{
  const gateway=configuredXpay(config)!
  const http=mockWechat(token,{errcode:42001},{...token,access_token:'renewed'},ok(),{errcode:-1},{errcode:0})
  await expect(gateway.lookup(order)).rejects.toThrow()
  expect(await gateway.lookup(order)).toMatchObject({kind:'paid'})
  expect(new URL(http.mock.calls[3][0]).searchParams.get('access_token')).toBe('renewed')
  await expect(gateway.delivered!(paid)).rejects.toThrow()
  await gateway.delivered!(paid)
  await gateway.delivered!(paid)
  expect(http).toHaveBeenCalledTimes(6)
})

it('已确认发货后再次查到旧的待发货快照，不重复补报',async()=>{
  const gateway=configuredXpay(config)!
  const confirmed={...paid,delivery_pending:false}
  const http=mockWechat(token,ok(),{errcode:0})
  expect(await gateway.lookup(confirmed)).toMatchObject({kind:'paid'})
  await gateway.delivered!(confirmed)
  expect(http).toHaveBeenCalledTimes(2)
})

it('网关返回非法 JSON 时只暴露统一错误，不携带渠道响应正文',async()=>{
  vi.stubGlobal('fetch',async()=>new Response('private-response-is-not-json'))
  await expect(configuredXpay(config)!.lookup(order)).rejects.toMatchObject({
    statusCode:502,message:'微信查单未能核实，请稍后重试'
  })
})

it('只允许明确待付且无实付的订单续签，旧道具不受新映射影响',async()=>{
  const gateway=configuredXpay({...config,STUDY_XPAY_PRODUCTS:'{"book":"goods02"}'})!
  mockWechat(token,ok({status:1,paid_fee:0}),ok({status:6}),ok({status:1}),ok({product_id:'goods01'}))
  expect(await gateway.lookup(order)).toBe('unpaid')
  await expect(gateway.lookup(order)).rejects.toThrow()
  await expect(gateway.lookup(order)).rejects.toThrow()
  expect(await gateway.lookup(order)).toMatchObject({kind:'paid'})
  expect(gateway.goodsId('book')).toBe('goods02')
  expect((await gateway.sign(order,'session-key')).signData).toContain('goods01')
})

it('首次核实时已进入退款流程或退款失败，保留待复核状态，不能直接重购或发货',async()=>{
  const gateway=configuredXpay(config)!
  mockWechat(token,ok({status:5}),ok({status:7}),ok({status:8,left_fee:50}))
  for(let i=0;i<3;i++)expect(await gateway.lookup(order)).toBe('review')
})

it('退款失败后原件仍待修复，下一次查单仍能重试文件验证',async()=>{
  const gateway=configuredXpay(config)!
  mockWechat(token,ok({status:7}),ok({status:7}))
  expect(await gateway.lookup({...paid,file_pending:true})).toMatchObject({kind:'refund_failed'})
  expect(await gateway.lookup({...paid,file_pending:false})).toBeNull()
})

it('退款中原件仍待核实时重复查单可重试文件验证，恢复后不重复处理',async()=>{
  const gateway=configuredXpay(config)!
  const refunding={...paid,state:'refunding' as const}
  mockWechat(token,ok({status:5}),ok({status:5}))
  expect(await gateway.lookup({...refunding,file_pending:true})).toMatchObject({kind:'refunding'})
  expect(await gateway.lookup({...refunding,file_pending:false})).toBeNull()
})
