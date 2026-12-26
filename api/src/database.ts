import {connectPostgres,type Database,type Queries} from './postgres'
import {PGlite} from '@electric-sql/pglite'
import {mkdir,readFile,rmdir,readdir} from 'node:fs/promises'
import {join} from 'node:path'

export async function openStore(root:string,postgres?:string,load?:(tx:Queries)=>Promise<void>){
  const lock=join(root,'.in-use')
  await mkdir(join(root,'objects'),{recursive:true,mode:0o700})
  await mkdir(lock).catch(error=>{
    if(error.code==='EEXIST')throw new Error('资料库使用中，请先停止工作台')
    throw error
  })
  let db:Database|undefined
  async function close(){
    await db?.close()
    await rmdir(lock)
  }
  try{
    const names=await readdir(root)
    if(postgres!==undefined?names.includes('db'):names.includes('.postgres-id'))throw new Error('资料目录与数据库类型不匹配，请使用新目录恢复备份')
    async function migrate(conn:Pick<Database,'exec'>){
      for(const name of ['001_catalog','002_orders','003_sessions','004_release'])
        await conn.exec(await readFile('api/db/'+name+'.sql','utf8'))
      await conn.exec("UPDATE downloads SET state='interrupted' WHERE state='sending'")
    }
    if(postgres!==undefined){
      db=await connectPostgres(postgres,root,async conn=>{
        await migrate(conn)
        if(load)await load(conn)
      })
    }else{
      db=await PGlite.create(join(root,'db'))
      await migrate(db)
      if(load)await db.transaction(load)
    }
    return {db,close}
  }catch(error){
    await close()
    throw error
  }
}
