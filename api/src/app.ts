import {registerOrders,type Identify} from './channel'
import {registerDownloads} from './downloads'
import Fastify from 'fastify'
import fastifyStatic from '@fastify/static'
import { PGlite } from '@electric-sql/pglite'
import { join, resolve } from 'node:path'
import { mkdir, readFile } from 'node:fs/promises'
import type { Readable } from 'node:stream'
import { catalog } from './catalog'
import { identity } from './identity'
import { Problem } from './error'

export async function createApp({root,password,web=false,identify}:{root:string;password:string;web?:boolean;identify?:Identify}) {
  const dir=join(root,'objects')
  await mkdir(dir,{recursive:true,mode:0o700})
  const db = await PGlite.create(join(root,'db'))
  await db.exec(await readFile(resolve('api/db/001_catalog.sql'),'utf8'))
  await db.exec(await readFile(resolve('api/db/002_orders.sql'),'utf8'))
  await db.exec(await readFile(resolve('api/db/003_sessions.sql'),'utf8'))
  await db.exec("UPDATE downloads SET state='interrupted' WHERE state='sending'")
  const items = catalog(db,dir)
  const app = Fastify({bodyLimit:65536})
  app.addHook('onClose',async()=>db.close())
  app.setErrorHandler((err:Error & {statusCode?:number},_,reply)=>{
    if (err instanceof Problem) return reply.code(err.statusCode).send({message:err.message})
    if (err.statusCode && err.statusCode<500) return reply.code(err.statusCode).send({message:'请求格式不正确'})
    console.error(err.message)
    return reply.code(500).send({message:'本机服务出现异常，请查看终端'})
  })
  identity(app,password)
  registerDownloads(app,db,items)
  registerOrders(app,db,identify)
  app.get('/catalog',()=>items.visible())
  app.get('/owner/items',()=>items.list())
  app.post<{Body:Parameters<typeof items.create>[0]}>('/owner/drafts',async (req,reply)=>{
    const result = await items.create(req.body)
    return reply.code(201).send(result)
  })
  app.post<{Params:{id:string;action:string};Body:Parameters<typeof items.change>[2]}>('/owner/:id/:action',
    req=>items.change(req.params.id,req.params.action,req.body))
  app.addContentTypeParser('application/octet-stream',(_,stream,done)=>done(null,stream))
  app.put<{Params:{id:string;op:string};Querystring:{name:string};Body:Readable}>('/owner/:id/:op',req=>{
    const {id,op} = req.params
    if (!['file','restore'].includes(op) || typeof req.query.name !== 'string' || req.headers['content-type'] !== 'application/octet-stream')
      throw new Problem(422,'请选择原件')
    return items.upload(id,req.query.name,req.body,Number(req.headers['content-length']),op==='restore')
  })
  app.get<{Params:{id:string}}>('/owner/:id/file',async(req,reply)=>{
    const {filename,open} = await items.openOriginal(req.params.id)
    return reply.header('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(filename))
      .type('application/octet-stream').send(open())
  })
  if (web) await app.register(fastifyStatic,{root:resolve('web/dist')})
  return app
}
