import {randomBytes,randomInt} from 'node:crypto'
import type {FastifyInstance,FastifyRequest} from 'fastify'
import type {PGlite} from '@electric-sql/pglite'
import type {catalog} from './catalog'
import {Problem} from './error'

function denied(){return new Problem(403,'本次请求无效或已过期，请重新生成二维码')}

export function downloads(db:PGlite,now=Date.now){
  async function create(browser:string){
    const id=randomBytes(16).toString('hex')
    const code=String(randomInt(10000)).padStart(4,'0')
    const expires=now()+120000
    await db.transaction(async tx=>{
      await tx.query("DELETE FROM downloads WHERE requested IS NULL AND (expires<=$1 OR browser=$2)",[now(),browser])
      await tx.query('INSERT INTO downloads(id,browser,code,expires,state) VALUES ($1,$2,$3,$4,\'waiting\')',[id,browser,code,expires])
    })
    return {id,code,expires}
  }

  // null is reserved for the authenticated owner route. No client-supplied buyer IDs.
  async function confirm(id:string,code:string,version:string,buyer:string|null){
    const result=await db.query(
      `UPDATE downloads d SET state='ready', version_id=v.id, order_id=o.id, expires=$5+300000::bigint
       FROM versions v LEFT JOIN orders o ON o.version_id=v.id AND o.buyer=$4 AND o.state IN ('paid','refunding')
       WHERE d.id=$1 AND d.code=$2 AND d.state='waiting' AND d.expires>$5
       AND v.id=$3 AND v.state IN ('preview','offline') AND v.file IS NOT NULL
       AND ($4::text IS NULL OR o.id IS NOT NULL) RETURNING d.id`,[id,code,version,buyer,now()])
    if(!result.rows.length)throw denied()
    return {ok:true}
  }
  async function status(id:string,browser:string){
    const row=(await db.query<{state:string;expires:string;filename:string|null}>(
      `SELECT d.state,d.expires,v.file->>'filename' AS filename FROM downloads d
       LEFT JOIN versions v ON d.version_id=v.id
       WHERE d.id=$1 AND d.browser=$2 AND d.expires>$3 AND d.state IN ('waiting','ready')`,
      [id,browser,now()])).rows[0]
    if(!row)throw denied()
    return {...row,expires:Number(row.expires)}
  }
  async function claim(id:string,browser:string){
    const result=await db.query<{version_id:string}>(
      `UPDATE downloads d SET state='sending',requested=now()
       FROM versions v WHERE d.id=$1 AND d.browser=$2 AND d.state='ready' AND d.expires>$3
       AND v.id=d.version_id AND v.state IN ('preview','offline')
       AND (d.order_id IS NULL OR EXISTS (SELECT 1 FROM orders o WHERE o.id=d.order_id AND o.state IN ('paid','refunding')))
       RETURNING d.version_id`,[id,browser,now()])
    if(!result.rows.length)throw denied()
    return result.rows[0].version_id
  }
  async function start(id:string){
    const result=await db.query(
      `UPDATE downloads d SET started=true
       WHERE d.id=$1 AND d.state='sending' AND NOT d.started AND d.expires>$2
       AND (d.order_id IS NULL OR EXISTS (SELECT 1 FROM orders o WHERE o.id=d.order_id AND o.state IN ('paid','refunding')))
       RETURNING d.id`,[id,now()])
    if(!result.rows.length)throw denied()
  }
  async function cancel(id:string,browser:string){
    await db.query("DELETE FROM downloads WHERE id=$1 AND browser=$2 AND state IN ('waiting','ready')",[id,browser])
    return {ok:true}
  }
  async function finish(id:string,success:boolean){
    await db.query("UPDATE downloads SET state=$2 WHERE id=$1 AND state='sending'",[id,success?'finished':'interrupted'])
  }
  async function history(){
    return (await db.query<{requested:Date;state:string;version_id:string}>(`SELECT requested,state,version_id FROM downloads
      WHERE requested IS NOT NULL ORDER BY requested DESC LIMIT 100`)).rows
  }
  return {create,confirm,status,claim,start,cancel,finish,history}
}

function credential(req:FastifyRequest){
  const key=req.headers.cookie?.split(/; */).find(c=>c.startsWith('pickup='))?.slice(7)
  if(!key||!/^[a-f0-9]{64}$/.test(key))throw denied()
  return key
}

export function registerDownloads(app:FastifyInstance,db:PGlite,items:ReturnType<typeof catalog>){
  const sessions=downloads(db)
  type Route={Params:{id:string}}
  app.post('/sessions',async(req,reply)=>{
    const key=req.headers.cookie?.includes('pickup=') ? credential(req) : randomBytes(32).toString('hex')
    reply.header('Set-Cookie','pickup='+key+'; Path=/sessions; HttpOnly; SameSite=Strict')
    return sessions.create(key)
  })
  app.get<Route>('/sessions/:id',req=>sessions.status(req.params.id,credential(req)))
  app.post<Route>('/sessions/:id/cancel',req=>sessions.cancel(req.params.id,credential(req)))
  app.post<Route & {Body:{code:string;version:string}}>('/owner/downloads/:id/confirm',req=>{
    if(!req.body?.version || !req.body.code)throw denied()
    return sessions.confirm(req.params.id,req.body.code,req.body.version,null)
  })
  app.get('/owner/downloads',()=>sessions.history())
  app.post<Route>('/sessions/:id/file',async(req,reply)=>{
    const {id}=req.params
    const version=await sessions.claim(id,credential(req))
    try{
      const original=await items.openOriginal(version)
      await sessions.start(id)
      if(reply.raw.destroyed){
        reply.hijack()
        await sessions.finish(id,false)
        return
      }
      const stream=original.open()
      reply.raw.once('close',()=>{
        sessions.finish(id,reply.raw.writableFinished && stream.readableEnded).catch(err=>app.log.error(err))
      })
      return reply.header('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(original.filename))
        .type('application/octet-stream').send(stream)
    }catch(error){
      await sessions.finish(id,false)
      throw error
    }
  })
}
