import {createHash} from 'node:crypto'
import {access,readdir,copyFile,mkdir,readFile,rm,stat,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {openStore} from './database'
import type {Version} from './catalog'
import {verify} from './storage'

const tables=['versions','orders','order_events','downloads','shop_binding'] as const
const digest=(data:string)=>createHash('sha256').update(data).digest('hex')

async function originals(from:string,to:string,versions:Version[]){
  const dir=join(to,'objects')
  await mkdir(dir,{recursive:true,mode:0o700})
  const sizes=new Map<string,number>()
  for(const {file,state} of versions){
    if(file===null&&state==='draft')continue
    if(!file||typeof file.filename!=='string'||!file.filename)throw new Error('版本缺少原件信息')
    if(!/^[a-f0-9]{64}$/.test(file.sha256))throw new Error('原件编号错误')
    if(!sizes.has(file.sha256)){
      await copyFile(join(from,'objects',file.sha256),join(dir,file.sha256))
      const path=await verify(dir,file)
      sizes.set(file.sha256,(await stat(path)).size)
    }
    if(sizes.get(file.sha256)!==file.bytes)throw new Error('原件大小与记录不一致')
  }
}

export async function backup(root:string,target:string,postgres?:string){
  await access(postgres===undefined?join(root,'db','PG_VERSION'):join(root,'.postgres-id'))
  const {db,close}=await openStore(root,postgres)
  let created=false
  try{
    await mkdir(target,{mode:0o700})
    created=true
    const snapshot:Record<string,unknown>={format:2}
    for(const name of tables){
      const source=name==='downloads'?
        "SELECT id,'' AS browser,'' AS code,0 AS expires,version_id,order_id,state,requested,started FROM downloads WHERE requested IS NOT NULL":
        'SELECT * FROM '+name
      snapshot[name]=(await db.query<{row:unknown}>('SELECT row_to_json(t) AS row FROM ('+source+') t')).rows.map(r=>r.row)
    }
    await originals(root,target,snapshot.versions as Version[])
    const data=JSON.stringify(snapshot)
    await writeFile(join(target,'snapshot.json'),data,{mode:0o600})
    await writeFile(join(target,'snapshot.sha256'),digest(data))
  }catch(error){
    if(created)await rm(target,{recursive:true,force:true})
    throw error
  }finally{await close()}
}

export async function restore(source:string,target:string,postgres?:string){
  const data=await readFile(join(source,'snapshot.json'),'utf8')
  if(digest(data)!==await readFile(join(source,'snapshot.sha256'),'utf8'))throw new Error('备份校验失败')
  const snapshot=JSON.parse(data)
  if(snapshot.format===1)snapshot.shop_binding=[]
  if(![1,2].includes(snapshot.format)||tables.some(t=>!Array.isArray(snapshot[t])))throw new Error('备份格式错误')
  await mkdir(target,{mode:0o700})
  let store:Awaited<ReturnType<typeof openStore>>|undefined
  try{
    store=await openStore(target,postgres,async tx=>{
      await originals(source,target,snapshot.versions)
      for(const name of tables)
        await tx.query('INSERT INTO '+name+' SELECT * FROM json_populate_recordset(NULL::'+name+',$1::json)',[JSON.stringify(snapshot[name])])
    })
  }catch(error){
    // A lost COMMIT acknowledgement may leave a live remote database.
    if(postgres!==undefined&&(await readdir(target)).includes('.postgres-id'))
      throw new Error('数据库提交结果不确定，已保留恢复目录，请核对目标库和原件',{cause:error})
    await rm(target,{recursive:true})
    throw error
  }
  await store.close()
}
