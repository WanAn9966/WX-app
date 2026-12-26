import {createHash} from 'node:crypto'
import {access,copyFile,mkdir,readFile,rm,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {openStore} from './database'
import {verify,type Original} from './storage'

const tables=['versions','orders','order_events','downloads'] as const
const digest=(data:string)=>createHash('sha256').update(data).digest('hex')

async function originals(from:string,to:string,versions:{file:Original|null}[]){
  const dir=join(to,'objects')
  await mkdir(dir,{recursive:true,mode:0o700})
  const seen=new Set<string>()
  for(const {file} of versions){
    if(!file||seen.has(file.sha256))continue
    if(!/^[a-f0-9]{64}$/.test(file.sha256))throw new Error('原件编号错误')
    await copyFile(join(from,'objects',file.sha256),join(dir,file.sha256))
    await verify(dir,file)
    seen.add(file.sha256)
  }
}

export async function backup(root:string,target:string){
  await access(join(root,'db','PG_VERSION'))
  const {db,close}=await openStore(root)
  try{
    await mkdir(target,{mode:0o700})
    const snapshot:Record<string,unknown>={format:1}
    for(const name of tables){
      const source=name==='downloads'?
        "SELECT id,'' AS browser,'' AS code,0 AS expires,version_id,order_id,state,requested,started FROM downloads WHERE requested IS NOT NULL":
        'SELECT * FROM '+name
      snapshot[name]=(await db.query<{row:unknown}>('SELECT row_to_json(t) AS row FROM ('+source+') t')).rows.map(r=>r.row)
    }
    await originals(root,target,snapshot.versions as {file:Original|null}[])
    const data=JSON.stringify(snapshot)
    await writeFile(join(target,'snapshot.json'),data,{mode:0o600})
    await writeFile(join(target,'snapshot.sha256'),digest(data))
  }finally{await close()}
}

export async function restore(source:string,target:string){
  const data=await readFile(join(source,'snapshot.json'),'utf8')
  if(digest(data)!==await readFile(join(source,'snapshot.sha256'),'utf8'))throw new Error('备份校验失败')
  const snapshot=JSON.parse(data)
  if(snapshot.format!==1||tables.some(t=>!Array.isArray(snapshot[t])))throw new Error('备份格式错误')
  await mkdir(target,{mode:0o700})
  const {db,close}=await openStore(target)
  try{
    await originals(source,target,snapshot.versions)
    await db.transaction(async tx=>{
      for(const name of tables)
        await tx.query('INSERT INTO '+name+' SELECT * FROM json_populate_recordset(NULL::'+name+',$1::json)',[JSON.stringify(snapshot[name])])
    })
  }catch(error){
    // Only this invocation's exclusively created directory, still locked.
    await db.close()
    await rm(target,{recursive:true})
    throw error
  }
  await close()
}
