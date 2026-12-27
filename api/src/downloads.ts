import {isPublic} from './identity'
import {randomBytes,randomInt} from 'node:crypto'
import type {FastifyInstance,FastifyRequest} from 'fastify'
import type {Database} from './postgres'
import type {catalog} from './catalog'
import {Problem} from './error'

function denied(){return new Problem(403,'本次请求无效或已过期，请重新生成二维码')}

export function downloads(db:Database,now=Date.now,scope:'local'|'public'='local'){
  const prefix=scope+':'
  const key=(browser:string)=>prefix+browser
  const authorized=`v.state IN ('preview','offline') AND v.file IS NOT NULL
    AND (d.order_id IS NULL OR EXISTS (SELECT 1 FROM orders o WHERE o.id=d.order_id
      AND o.version_id=d.version_id AND o.state IN ('paid','refunding') AND o.file_pending IS NOT TRUE))`
  async function create(browser:string){
    const id=randomBytes(16).toString('hex')
    const code=String(randomInt(10000)).padStart(4,'0')
    const expires=now()+120000
    await db.transaction(async tx=>{
      await tx.query("DELETE FROM downloads WHERE requested IS NULL AND (expires<=$1 OR browser=$2)",[now(),key(browser)])
      await tx.query("UPDATE downloads SET state='interrupted' WHERE browser=$1 AND state='sending' AND NOT started",[key(browser)])
      await tx.query('INSERT INTO downloads(id,browser,code,expires,state) VALUES ($1,$2,$3,$4,\'waiting\')',[id,key(browser),code,expires])
    })
    return {id,code,expires}
  }

  // The owner selects a version. Buyers must reference their own exact order.
  async function confirm(id:string,code:string,reference:string,buyer:string|null){
    if(scope==='public'&&buyer===null)throw denied()
    const result=await db.query(
      `UPDATE downloads d SET state='ready', version_id=v.id, order_id=o.id, expires=$5+300000::bigint
       FROM versions v LEFT JOIN orders o ON o.version_id=v.id AND o.buyer=$4 AND o.state IN ('paid','refunding') AND o.file_pending IS NOT TRUE
       WHERE d.id=$1 AND starts_with(d.browser,$6) AND d.code=$2 AND d.state='waiting' AND d.expires>$5
       AND v.state IN ('preview','offline') AND v.file IS NOT NULL
       AND (($4::text IS NULL AND v.id=$3) OR o.id=$3) RETURNING d.id`,[id,code,reference,buyer,now(),prefix])
    if(!result.rows.length)throw denied()
    return {ok:true}
  }
  async function status(id:string,browser:string){
    const row=(await db.query<{state:string;expires:string;filename:string|null;bytes:number|null}>(
      `SELECT d.state,d.expires,v.file->>'filename' AS filename,v.file->'bytes' AS bytes FROM downloads d
       LEFT JOIN versions v ON d.version_id=v.id
       WHERE d.id=$1 AND d.browser=$2 AND d.expires>$3
       AND (d.state='waiting' OR (d.state='ready' AND ${authorized}))`,
      [id,key(browser),now()])).rows[0]
    if(!row)throw denied()
    return {...row,expires:Number(row.expires)}
  }
  async function claim(id:string,browser:string){
    const result=await db.query<{version_id:string}>(
      `UPDATE downloads d SET state='sending',requested=now()
       FROM versions v WHERE d.id=$1 AND d.browser=$2 AND d.state='ready' AND d.expires>$3
       AND v.id=d.version_id AND ${authorized}
       RETURNING d.version_id`,[id,key(browser),now()])
    if(!result.rows.length)throw denied()
    return result.rows[0].version_id
  }
  async function start(id:string){
    const result=await db.query<{bytes:number}>(
      `UPDATE downloads d SET started=true FROM versions v
       WHERE d.id=$1 AND starts_with(d.browser,$3) AND d.state='sending' AND NOT d.started AND d.expires>$2
       AND v.id=d.version_id AND ${authorized}
       RETURNING v.file->'bytes' AS bytes`,[id,now(),prefix])
    if(!result.rows.length)throw denied()
    const {bytes}=result.rows[0]
    if(!Number.isSafeInteger(bytes)||bytes<1)throw new Problem(409,'原件大小无效，请联系店主')
    return bytes
  }
  async function cancel(id:string,browser:string){
    const result=await db.query(`UPDATE downloads SET state=CASE WHEN state='sending' THEN 'interrupted' ELSE 'cancelled' END
      WHERE id=$1 AND browser=$2 AND state IN ('waiting','ready','sending') AND NOT started RETURNING id`,[id,key(browser)])
    if(!result.rows.length)throw denied()
    return {ok:true}
  }
  async function finish(id:string,success:boolean){
    await db.query("UPDATE downloads SET state=$2 WHERE id=$1 AND starts_with(browser,$3) AND state='sending'",[id,success?'finished':'interrupted',prefix])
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

export function registerDownloads(app:FastifyInstance,db:Database,items:ReturnType<typeof catalog>){
  const local=downloads(db),external=downloads(db,Date.now,'public')
  const sessions=(req:FastifyRequest)=>isPublic(req)?external:local
  type Route={Params:{id:string}}
  app.post('/sessions',async(req,reply)=>{
    const key=req.headers.cookie?.includes('pickup=') ? credential(req) : randomBytes(32).toString('hex')
    reply.header('Set-Cookie','pickup='+key+'; Path=/sessions; HttpOnly; SameSite=Strict'+(isPublic(req)?'; Secure':''))
    return sessions(req).create(key)
  })
  app.get<Route>('/sessions/:id',req=>sessions(req).status(req.params.id,credential(req)))
  app.post<Route>('/sessions/:id/cancel',req=>sessions(req).cancel(req.params.id,credential(req)))
  app.post<Route & {Body:{code:string;version:string}}>('/owner/downloads/:id/confirm',req=>{
    if(!req.body?.version || !req.body.code)throw denied()
    return local.confirm(req.params.id,req.body.code,req.body.version,null)
  })
  app.get('/owner/downloads',()=>local.history())
  app.post<Route>('/sessions/:id/file',async(req,reply)=>{
    const {id}=req.params
    const transfer=sessions(req)
    const version=await transfer.claim(id,credential(req))
    try{
      const original=await items.openOriginal(version)
      const bytes=await transfer.start(id)
      if(reply.raw.destroyed){
        reply.hijack()
        await transfer.finish(id,false)
        return
      }
      const stream=original.open()
      reply.raw.once('close',()=>{
        transfer.finish(id,reply.raw.writableFinished && stream.readableEnded && stream.bytesRead===bytes).catch(err=>app.log.error(err))
      })
      return reply.header('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(original.filename))
        .type('application/octet-stream').send(stream)
    }catch(error){
      await transfer.finish(id,false)
      throw error
    }
  })
}
