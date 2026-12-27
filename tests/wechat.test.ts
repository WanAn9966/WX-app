import {it,expect,vi} from 'vitest'
import {codeExchange,sessionStore,publicOrigin} from '../api/src/wechat'

it('微信登录只接受可信返回，错误码或缺失字段不能换取身份',async()=>{
  const request=vi.fn()
  const exchange=codeExchange('app-id','app-secret',request)
  request.mockResolvedValueOnce(Response.json({openid:'buyer',session_key:'session'}))
  expect(await exchange('wx-code')).toEqual({buyer:'buyer',sessionKey:'session'})
  const target=new URL(request.mock.calls[0][0])
  expect(target.origin+target.pathname).toBe('https://api.weixin.qq.com/sns/jscode2session')
  expect(target.searchParams.get('js_code')).toBe('wx-code')
  expect(target.searchParams.get('grant_type')).toBe('authorization_code')
  for(const body of [{errcode:40029,openid:'buyer',session_key:'bad'},{openid:'buyer'},{session_key:'fake'}]){
    request.mockResolvedValueOnce(Response.json(body))
    await expect(exchange('wx-code')).rejects.toThrow(/登录/)
  }
  request.mockRejectedValueOnce(new Error('contains app-secret'))
  await expect(exchange('wx-code')).rejects.toThrow(/微信服务/)
})

it('同一账号重新登录后撤销旧令牌，过期后拒绝，密钥不下发',()=>{
  let clock=0
  const sessions=sessionStore(()=>clock)
  const identity={buyer:'alice',sessionKey:'secret'}
  const first=sessions.issue(identity)
  expect(JSON.stringify(first)).not.toMatch(/alice|secret/)
  expect(sessions.read('Bearer '+first.token)).toEqual(identity)
  const current=sessions.issue(identity)
  expect(sessions.read('Bearer '+first.token)).toBeUndefined()
  expect(sessions.read('Bearer '+current.token)).toEqual(identity)
  clock=current.expires
  expect(sessions.read('Bearer '+current.token)).toBeUndefined()
})

it('公开入口只允许无路径的 HTTPS 域名',()=>{
  expect(publicOrigin('https://store.example.com')).toBe('https://store.example.com')
  for(const bad of ['https://user@example.com','http://example.com','https://localhost','https://example.com/path','https://127.0.0.1','https://example.com/?q=x'])
    expect(()=>publicOrigin(bad)).toThrow()
})

it('拒绝无法用于正式小程序的域名，不把错误的域名配置带到线上',()=>{
  const label='a'.repeat(63)
  expect(publicOrigin('https://'+label+'.example.com')).toBe('https://'+label+'.example.com')
  for(const host of ['-shop.example.com','shop-.example.com',label+'a.example.com',[label,label,label,label,'com'].join('.')])
    expect(()=>publicOrigin('https://'+host),host).toThrow()
})

it('微信登录返回不完整的响应时不泄漏错误内容，也不当作买家登录错误',async()=>{
  const exchange=codeExchange('app-id','test',async()=>new Response('broken private-session-key'))
  await expect(exchange('code')).rejects.toMatchObject({statusCode:503,message:'微信服务不可用，请稍后重试'})
})
