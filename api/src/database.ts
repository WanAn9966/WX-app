import {PGlite} from '@electric-sql/pglite'
import {mkdir,readFile,rmdir} from 'node:fs/promises'
import {join} from 'node:path'

export async function openStore(root:string){
  const lock=join(root,'.in-use')
  await mkdir(join(root,'objects'),{recursive:true,mode:0o700})
  await mkdir(lock).catch(error=>{
    if(error.code==='EEXIST')throw new Error('资料库使用中，请先停止工作台')
    throw error
  })
  let db:PGlite|undefined
  async function close(){
    await db?.close()
    await rmdir(lock)
  }
  try{
    db=await PGlite.create(join(root,'db'))
    for(const name of ['001_catalog','002_orders','003_sessions'])
      await db.exec(await readFile('api/db/'+name+'.sql','utf8'))
    await db.exec("UPDATE downloads SET state='interrupted' WHERE state='sending'")
    return {db,close}
  }catch(error){
    await close()
    throw error
  }
}
