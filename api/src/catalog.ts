import {approvalFor,type Release} from './release'
import type {Mirror} from './cos'
import type {Order} from './orders'
import type {Database} from './postgres'
import { randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import type { Readable } from 'node:stream'
import { Problem } from './error'
import { save, verify, type Original } from './storage'

const fields = ['title','version','audience','description','contents','preview','license','contact','environment'] as const
type Meta = Record<typeof fields[number],string> & {
  priceFen:number
  kind:'project'|'interview'|'other'
  approved:boolean
  tags:string[]
}
export type Version = {
  id:string; product:string; published?:boolean|null; state:'draft'|'offline'|'blocked'|'preview'
  meta:Meta; file:Original|null; pending:boolean; reason:string|null; shown_at:Date|null
}

export type OwnerVersion=Version&{revision:string}
const changed=()=>new Problem(409,'版本已在其他窗口更新，请刷新页面后重新核对')

function price(value:number) {
  if (!Number.isSafeInteger(value) || value < 1 || value > 99999999)
    throw new Problem(422,'请输入有效价格，最多两位小数')
  return value
}

function metadata(body:Meta): Meta {
  if (!body || !['project','interview','other'].includes(body.kind) ||
      !Array.isArray(body.tags) || body.tags.some(x=>typeof x !== 'string' || x.length>40))
    throw new Problem(422,'请检查分类和标签')
  const text = {} as Record<typeof fields[number],string>
  for (const key of fields) {
    if (typeof body[key] !== 'string' || body[key].length>4000) throw new Problem(422,'请检查资料信息')
    text[key] = body[key].trim()
  }
  return {...text,priceFen:price(body.priceFen),kind:body.kind,tags:body.tags,approved:body.approved===true}
}

export function catalog(db:Database, dir:string,mirror?:Mirror,release?:Release) {
  async function original(file:Original){
    try{return await verify(dir,file)}
    catch(error){
      if(!mirror||!(error instanceof Problem)||error.statusCode!==409)throw error
      await mirror.recover(dir,file)
      return verify(dir,file)
    }
  }
  async function find(id:string) {
    const item = (await db.query<OwnerVersion>('SELECT *,xmin::text AS revision FROM versions WHERE id=$1',[id])).rows[0]
    if (!item) throw new Problem(404,'资料不存在')
    return item
  }

  async function create(body:Meta & {parentId?:string;draftId?:string;replacing?:boolean}) {
    const meta = metadata(body)
    if (!meta.title) throw new Problem(422,'请填写标题')
    const {draftId,parentId}=body
    const uuidV4=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    if(draftId!==undefined&&(typeof draftId!=='string'||!uuidV4.test(draftId)))
      throw new Problem(422,'草稿编号无效，请重新创建草稿')
    const id=draftId===undefined?randomUUID():draftId
    const product=parentId?(await find(parentId)).product:(draftId?'p-'+draftId:randomUUID())
    const args=[id,product,JSON.stringify(meta),body.replacing===true]
    type Created={id:string;revision:string}
    const result=await db.query<Created>(`INSERT INTO versions(id,product,meta,pending,created_revision)
      VALUES ($1,$2,$3,$4,pg_current_xact_id()::xid::text)
      ON CONFLICT (id) DO NOTHING RETURNING id,xmin::text AS revision`,args)
    if(result.rows.length)return result.rows[0]
    // A second editor can reserve a different file without changing the metadata.
    const existing=await db.query<Created>(`SELECT id,xmin::text AS revision FROM versions
      WHERE id=$1 AND product=$2 AND meta=$3 AND pending=$4 AND state='draft' AND file IS NULL
        AND created_revision=xmin::text`,args)
    if(!existing.rows.length)throw changed()
    return {...existing.rows[0],reused:true}
  }

  async function upload(id:string, name:string, stream:Readable, size:number, restore:boolean, expectedRevision?:string) {
    const row = await find(id)
    if(expectedRevision!==undefined&&expectedRevision!==row.revision)throw changed()
    if (restore && !row.file) throw new Problem(409,'没有可恢复的原件')
    if (!restore && row.state !== 'draft') throw new Problem(409,'换文件请新建版本')
    // A revision already marked pending can be retried until one upload commits it.
    let revision=row.revision
    if(!restore&&(!row.pending||expectedRevision===undefined)){
      const started=await db.query<{revision:string}>(
        "UPDATE versions SET pending=true WHERE id=$1 AND state='draft' AND xmin::text=$2 RETURNING xmin::text AS revision",[id,row.revision])
      if(!started.rows.length)throw changed()
      revision=started.rows[0].revision
    }
    const file = await save(dir,name,stream,size,restore && row.file ? row.file : undefined)
    if(mirror){
      await mirror.put(dir,file).catch(()=>{throw new Problem(503,'私有存储上传失败，请重新上传')})
    }
    if (!restore) {
      const res=await db.query<{revision:string}>(
        "UPDATE versions SET file=$2,pending=false WHERE id=$1 AND state='draft' AND xmin::text=$3 RETURNING xmin::text AS revision",
        [id,JSON.stringify(file),revision])
      if (!res.rows.length) throw changed()
      return {ok:true,revision:res.rows[0].revision}
    }
    return {ok:true}
  }

  function verifyVersionFile(id:string,file:Original){
    return original(file).catch(async error=>{
      // A failed check affects every buyer of this version, including unused grants.
      if(release)await db.query(`WITH affected AS (
        UPDATE orders SET file_pending=true WHERE version_id=$1 AND state IN ('paid','refunding')
          AND file_pending IS NOT TRUE RETURNING id
      ) UPDATE downloads SET state=CASE WHEN state='ready' THEN 'cancelled' ELSE 'interrupted' END
        WHERE order_id IN (SELECT id FROM affected) AND state IN ('ready','sending') AND NOT started`,[id])
      throw error
    })
  }

  async function verifySale({id,file}:Version){
    if(!file)throw new Problem(409,'该商品尚未准备好')
    try{await verifyVersionFile(id,file)}
    catch{throw new Problem(503,'原件暂不可用，请稍后再购买')}
  }

  async function openOriginal(id:string) {
    const row = await find(id)
    if (row.state === 'blocked') throw new Problem(403,'原件已停发')
    if (!row.file) throw new Problem(404,'尚未上传原件')
    const path=await verifyVersionFile(id,row.file)
    return {filename:row.file.filename,open:()=>createReadStream(path)}
  }

  async function verifyOrderFile(order:Order){
    try{await openOriginal(order.version_id)}
    catch{throw new Problem(503,'付款已记录，原件待核实，请联系店主')}
    if(order.file_pending)await db.query(`UPDATE orders o SET file_pending=false FROM versions v
      WHERE o.id=$1 AND o.version_id=v.id AND v.state IN ('preview','offline')
      AND o.state IN ('paid','refunding') AND o.trade IS NOT NULL`,[order.id])
  }

  async function change(id:string, action:string, body: Meta & {reason?:string; replacing?:boolean; revision?:string}) {
    if (action === 'publish'&&!release) throw new Problem(403,'尚未获准正式销售，仅可本机预览')
    return db.transaction(async tx => {
      const row = (await tx.query<OwnerVersion>('SELECT *,xmin::text AS revision FROM versions WHERE id=$1 FOR UPDATE',[id])).rows[0]
      if (!row) throw new Problem(404,'资料不存在')
      if(body?.revision!==undefined&&body.revision!==row.revision)throw changed()
      const {meta,file,state,product} = row
      if(action==='publish'&&state==='preview'){
        if(!approvalFor(release,id,meta.kind,meta.priceFen))throw new Problem(409,'该版本尚未登记审批信息或价格已变化')
        if(!file||!meta.approved||row.pending)throw new Problem(409,'请核对授权和原件')
        await original(file)
        await tx.query('UPDATE versions SET published=true,shown_at=now() WHERE id=$1 AND published IS NOT TRUE',[id])
      }else if (action === 'edit' && state === 'draft') {
        const next = metadata(body)
        if (!next.title) throw new Problem(422,'请填写标题')
        const updated=await tx.query<{revision:string}>(
          'UPDATE versions SET meta=$2,pending=pending OR $3 WHERE id=$1 RETURNING xmin::text AS revision',
          [id,JSON.stringify(next),body.replacing===true])
        return {ok:true,revision:updated.rows[0].revision}
      } else if (action === 'price') {
        await tx.query('UPDATE versions SET meta=$2 WHERE id=$1',[id,JSON.stringify({...meta,priceFen:price(body?.priceFen)})])
      } else if (action === 'preview' && (state === 'draft' || state === 'offline')) {
        if (row.pending) throw new Problem(422,'替换尚未完成，请重新上传原件')
        if (!file || !meta.approved || fields.some(k=>!meta[k]))
          throw new Problem(422,'请填写完整资料、上传原件并确认销售授权')
        await original(file)
        const dup = await tx.query("SELECT id FROM versions WHERE product=$1 AND id<>$2 AND state<>'draft' AND meta->>'version'=$3",[product,id,meta.version])
        if (dup.rows.length) throw new Problem(409,'同一商品的版本号不能重复')
        await tx.query("UPDATE versions SET state='offline',reason='换版自动下架' WHERE product=$1 AND state='preview'",[product])
        await tx.query("UPDATE versions SET state='preview',reason=NULL,shown_at=now() WHERE id=$1",[id])
      } else if (action === 'offline' && state === 'preview') {
        await tx.query("UPDATE versions SET state='offline',reason='店主普通下架' WHERE id=$1",[id])
      } else if (action === 'block' && (state === 'preview'||state === 'offline')) {
        if (typeof body?.reason !== 'string' || !body.reason.trim()) throw new Problem(422,'请说明停发原因')
        await tx.query("UPDATE versions SET state='blocked',reason=$2 WHERE id=$1",[id,body.reason.trim()])
      } else if (action === 'review' && state === 'blocked' && body?.approved === true) {
        if (!file) throw new Problem(409,'未找到原件')
        await original(file)
        await tx.query("UPDATE versions SET state='offline',reason='已复核，原停发原因：'||reason WHERE id=$1",[id])
      } else throw new Problem(409,'当前状态不允许此操作')
      return {ok:true}
    })
  }
  async function visible(external=false) {
    const rows = (await db.query<Version>("SELECT * FROM versions WHERE state='preview' ORDER BY shown_at DESC")).rows
    return rows.filter(v=>!external||v.published&&approvalFor(release,v.id,v.meta.kind,v.meta.priceFen))
      .map(({meta,id,product,file,shown_at}) => {
      const {approved,...info} = meta
      if (!file || !shown_at) throw new Error('预览版本缺少文件或日期')
      const visual = {
        project:{icon:'CodeXml',tone:'blue'},
        interview:{icon:'BookOpen',tone:'orange'},
        other:{icon:'Database',tone:'navy'}
      }
      return {...info,...(external?{versionId:id}:{}),...visual[meta.kind],id:product,bytes:file.bytes,filename:file.filename,publishedAt:shown_at.toISOString()}
    })
  }
  return {create,change,upload,openOriginal,verifySale,verifyOrderFile,visible,
    list:async () => (await db.query<OwnerVersion>('SELECT *,xmin::text AS revision FROM versions ORDER BY created_at DESC')).rows}
}
