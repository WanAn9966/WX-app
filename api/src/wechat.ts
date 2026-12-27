import {randomBytes} from 'node:crypto'
import type {FastifyInstance,FastifyRequest} from 'fastify'
import {Problem} from './error'

type Login={buyer:string;sessionKey:string}
export type Exchange=(code:string)=>Promise<Login>

export function publicOrigin(value:string){
  const url=new URL(value)
  if(url.origin!==value||url.protocol!=='https:'||url.port||url.hostname.length>253||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(url.hostname))
    throw new Error('公开网址应为 HTTPS 域名，不包含路径或端口')
  return url.origin
}

export function codeExchange(appid:string,secret:string,request=fetch):Exchange{
  return async code=>{
    const url=new URL('https://api.weixin.qq.com/sns/jscode2session')
    url.search=new URLSearchParams({appid,secret,js_code:code,grant_type:'authorization_code'}).toString()
    const unavailable=()=>new Problem(503,'微信服务不可用，请稍后重试')
    const response=await request(url,{signal:AbortSignal.timeout(6000),redirect:'error'})
      .catch(()=>{throw unavailable()})
    if(!response.ok)throw unavailable()
    const data=await response.json().catch(()=>{throw unavailable()})
    if(data?.errcode||typeof data?.openid!=='string'||!data.openid||typeof data.session_key!=='string'||!data.session_key)
      throw new Problem(401,'微信登录失败，请重新登录')
    return {buyer:data.openid,sessionKey:data.session_key}
  }
}

export function sessionStore(now=Date.now){
  const active=new Map<string,{identity:Login;expires:number}>()
  function clearExpired(buyer?:string){
    const time=now()
    for(const [key,session] of active)
      if(session.expires<=time||session.identity.buyer===buyer)active.delete(key)
  }
  function issue(identity:Login){
    clearExpired(identity.buyer)
    const time=now()
    const token=randomBytes(32).toString('hex'),expires=time+3600000
    active.set(token,{identity,expires})
    return {token,expires}
  }
  function read(header:string|undefined){
    if(!header?.startsWith('Bearer '))return
    const token=header.slice(7),session=active.get(token)
    if(session&&session.expires>now())return session.identity
    active.delete(token)
  }
  return {issue,read,clearExpired,clear:()=>active.clear()}
}

export function registerWechat(app:FastifyInstance,exchange:Exchange){
  const sessions=sessionStore()
  const clean=setInterval(()=>sessions.clearExpired(),600000)
  clean.unref()
  app.addHook('onClose',async()=>{clearInterval(clean);sessions.clear()})
  app.post<{Body:{code:string}}>('/wechat/login',async req=>{
    if(typeof req.body?.code!=='string'||!/^[-\w]{1,128}$/.test(req.body.code))
      throw new Problem(400,'需要微信登录凭证')
    return sessions.issue(await exchange(req.body.code))
  })
  return (req:FastifyRequest)=>{
    const user=sessions.read(req.headers.authorization)
    if(!user)throw new Problem(401,'微信登录已过期')
    return user
  }
}
