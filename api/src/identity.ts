import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { Problem } from './error'

export function identity(app: FastifyInstance, password: string) {
  const expected = Buffer.from(password)
  if (!expected.length) throw new Error('缺少本机登录口令')
  let session = ''
  let until = 0
  const flags = '; Path=/; HttpOnly; SameSite=Strict'
  app.addHook('onRequest', async (req, reply) => {
    const { host, origin } = req.headers
    if (!host || !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host) ||
        (origin && origin !== 'http://' + host)) throw new Problem(403, '仅允许本机同源访问')
    reply.header('X-Content-Type-Options','nosniff')
    reply.header('X-Frame-Options','DENY')
    reply.header('Cache-Control','no-store')
    if (req.routeOptions.url?.startsWith('/owner/') || req.routeOptions.url === '/logout') {
      if (!session || Date.now() >= until || !req.headers.cookie?.split(/; */).includes('store=' + session)) {
        throw new Problem(403, '请使用本机口令登录')
      }
    }
  })
  app.post<{ Body:{password:string} }>('/login', async (req,reply) => {
    if (typeof req.body?.password !== 'string') throw new Problem(403, '口令不正确')
    const value = Buffer.from(req.body.password)
    if (value.length !== expected.length || !timingSafeEqual(value,expected)) throw new Problem(403,'口令不正确')
    session = randomBytes(32).toString('hex')
    until = Date.now() + 8 * 3600000
    reply.header('Set-Cookie','store=' + session + flags + '; Max-Age=28800')
    return {ok:true}
  })
  app.post('/logout', async (_,reply) => {
    session = ''
    reply.header('Set-Cookie','store=' + flags + '; Max-Age=0')
    return {ok:true}
  })
}
