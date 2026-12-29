import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { FastifyInstance,FastifyRequest } from 'fastify'
import type { Database } from './postgres'
import { Problem } from './error'

export function isPublic(req:FastifyRequest){
  return req.headers['x-forwarded-proto']==='https'
}

export async function ownerPassword(root:string){
  const path=join(root,'.owner-password')
  const read=async()=>{
    const value=(await readFile(path,'utf8')).trim()
    if(!/^[a-f0-9]{24}$/.test(value))throw new Error('店主口令文件格式无效')
    return value
  }
  try{return await read()}catch(error){
    if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error
  }
  await mkdir(root,{recursive:true,mode:0o700})
  const password=randomBytes(12).toString('hex')
  try{await writeFile(path,password+'\n',{flag:'wx',mode:0o600})}
  catch(error){
    if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error
    return read()
  }
  return password
}

function ownerToken(req:FastifyRequest){
  return req.headers.cookie?.split(/; */).map(part=>/^store=([a-f0-9]{64})$/.exec(part)).find(Boolean)?.[1]
}

export function identity(app: FastifyInstance, db:Database, password: string, publicOrigin?:string) {
  const expected = Buffer.from(password)
  if (!expected.length) throw new Error('缺少本机登录口令')
  const maxAge=30*24*60*60
  const digest=(token:string)=>createHmac('sha256',expected).update(token).digest('hex')
  const flags = '; Path=/; HttpOnly; SameSite=Strict'
  app.addHook('onRequest', async (req, reply) => {
    const { host, origin } = req.headers
    const path=req.url.split('?')[0]
    if(isPublic(req)){
      const client=path==='/wechat/login'||path==='/catalog'||path==='/me/orders'||
        /^\/me\/orders\/[a-f0-9-]{36}\/(sync|cancel)$/.test(path)||/^\/me\/downloads\/[a-f0-9]{32}\/confirm$/.test(path)
      const pickup=path==='/'||path==='/index.html'||/^\/assets\/pickup-[\w-]+\.(css|js)$/.test(path)||
        path==='/sessions'||/^\/sessions\/[a-f0-9]{32}(\/(file|cancel))?$/.test(path)
      if(!publicOrigin||'https://'+host!==publicOrigin||(!client&&!pickup)||
        (origin&&origin!==publicOrigin&&!(client&&origin==='https://servicewechat.com')))
        throw new Problem(403,'此入口不可用')
    }else if(!host||!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)||
      req.headers['x-forwarded-proto']!==undefined||(origin&&origin!=='http://'+host)||
      (publicOrigin&&(path==='/wechat/login'||path.startsWith('/me/')))){
      throw new Problem(403,'仅允许本机同源访问')
    }
    reply.header('X-Content-Type-Options','nosniff')
    reply.header('X-Frame-Options','DENY')
    reply.header('Cache-Control','no-store')
    if (req.routeOptions.url?.startsWith('/owner/') || req.routeOptions.url === '/logout') {
      const token=ownerToken(req)
      if (!token || !(await db.query(
        'SELECT id FROM owner_session WHERE id=1 AND token_hash=$1 AND expires_at>$2',
        [digest(token),Date.now()]
      )).rows.length) {
        throw new Problem(403, '请使用本机口令登录')
      }
    }
  })
  app.post<{ Body:{password:string} }>('/login', async (req,reply) => {
    if (typeof req.body?.password !== 'string') throw new Problem(403, '口令不正确')
    const value = Buffer.from(req.body.password)
    if (value.length !== expected.length || !timingSafeEqual(value,expected)) throw new Problem(403,'口令不正确')
    const session=randomBytes(32).toString('hex')
    await db.query(`INSERT INTO owner_session(id,token_hash,expires_at) VALUES (1,$1,$2)
      ON CONFLICT (id) DO UPDATE SET token_hash=EXCLUDED.token_hash,expires_at=EXCLUDED.expires_at`,
      [digest(session),Date.now()+maxAge*1000])
    reply.header('Set-Cookie','store=' + session + flags + '; Max-Age='+maxAge)
    return {ok:true}
  })
  app.post('/logout', async (req,reply) => {
    const token=ownerToken(req)
    if(token)await db.query('DELETE FROM owner_session WHERE id=1 AND token_hash=$1',[digest(token)])
    reply.header('Set-Cookie','store=' + flags + '; Max-Age=0')
    return {ok:true}
  })
}
