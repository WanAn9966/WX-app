import type {Mirror} from './cos'
import {registerOrders,type Identify} from './channel'
import {registerDownloads} from './downloads'
import Fastify from 'fastify'
import fastifyStatic from '@fastify/static'
import {openStore} from './database'
import { join, resolve } from 'node:path'
import type { Readable } from 'node:stream'
import { catalog } from './catalog'
import {bindRelease,purchasable,type Release} from './release'
import { identity,isPublic } from './identity'
import { Problem } from './error'

export async function createApp({root,password,web=false,identify,postgres,mirror,release}:{release?:Release;mirror?:Mirror;postgres?:string;root:string;password:string;web?:boolean;identify?:Identify}) {
  const dir=join(root,'objects')
  const {db,close}=await openStore(root,postgres)
  if(release){
    try{await bindRelease(db,release)}catch(error){await close();throw error}
  }
  const items = catalog(db,dir,mirror,release)
  const app = Fastify({bodyLimit:65536})
  app.addHook('onClose',close)
  app.setErrorHandler((err:Error & {statusCode?:number},_,reply)=>{
    if (err instanceof Problem) return reply.code(err.statusCode).send({message:err.message})
    if (err.statusCode && err.statusCode<500) return reply.code(err.statusCode).send({message:'请求格式不正确'})
    console.error(err.message)
    return reply.code(500).send({message:'本机服务出现异常，请查看终端'})
  })
  identity(app,db,password,release?.origin)
  registerDownloads(app,db,items)
  registerOrders(app,db,items,identify,release)
  app.get<{Querystring:{platform?:string}}>('/catalog',async req=>{
    if(!isPublic(req))return items.visible()
    const rows=await items.visible(true)
    return rows.map(row=>({...row,purchasable:!!row.versionId&&
      purchasable(release,row.id,row.versionId,row.kind,row.priceFen,req.query.platform)}))
  })
  app.get('/owner/release',()=>({
    external:!!release,configured:!!release?.gateway,sales:!!release?.sales,
    approvals:release?.approvals.map(a=>({versionId:a.versionId,priceFen:a.priceFen,kind:a.kind,platforms:a.platforms}))
  }))
  app.get('/owner/items',()=>items.list())
  const metadataLimit={bodyLimit:256*1024}
  app.post<{Body:Parameters<typeof items.create>[0]}>('/owner/drafts',metadataLimit,async (req,reply)=>{
    const result = await items.create(req.body)
    return reply.code(201).send(result)
  })
  app.post<{Params:{id:string;action:string};Body:Parameters<typeof items.change>[2]}>('/owner/:id/:action',metadataLimit,
    req=>items.change(req.params.id,req.params.action,req.body))
  app.addContentTypeParser('application/octet-stream',(_,stream,done)=>done(null,stream))
  app.put<{Params:{id:string;op:string};Querystring:{name:string;revision?:string};Body:Readable}>('/owner/:id/:op',req=>{
    const {id,op} = req.params
    if (!['file','restore'].includes(op) || typeof req.query.name !== 'string' || req.headers['content-type'] !== 'application/octet-stream')
      throw new Problem(422,'请选择原件')
    return items.upload(id,req.query.name,req.body,Number(req.headers['content-length']),op==='restore',req.query.revision)
  })
  app.get<{Params:{id:string}}>('/owner/:id/file',async(req,reply)=>{
    const {filename,open} = await items.openOriginal(req.params.id)
    return reply.header('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(filename))
      .type('application/octet-stream').send(open())
  })
  if(web){
    await app.register(fastifyStatic,{root:resolve('web/dist')})
    for(const path of ['/','/index.html'])
      app.get(path,(req,reply)=>reply.sendFile(isPublic(req)?'portal.html':'index.html'))
  }
  return app
}
