import {Client} from 'pg'
import {randomUUID} from 'node:crypto'
import {readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'

export interface Queries{
  query<T=unknown>(sql:string,args?:unknown[]):Promise<{rows:T[]}>
}
export interface Database extends Queries{
  transaction<T>(work:(tx:Queries)=>Promise<T>):Promise<T>
  exec(sql:string):Promise<unknown>
  close():Promise<void>
}

export async function connectPostgres(url:string,root:string,initialize:(db:Pick<Database,'query'|'exec'>)=>Promise<void>):Promise<Database>{
  if(!/^postgres(ql)?:\/\//.test(url))throw new Error('PostgreSQL 连接地址无效')
  const client=new Client({connectionString:url,connectionTimeoutMillis:8000})
  await client.connect()
  client.on('error',()=>console.error('数据库连接中断，请检查后重启工作台'))
  try{
    const lock=await client.query('SELECT pg_try_advisory_lock(1843217) AS acquired')
    if(!lock.rows[0].acquired)throw new Error('远程资料库使用中')
    await client.query('BEGIN')
    const marker=join(root,'.postgres-id')
    const current=await readFile(marker,'utf8').catch(e=>{
      if(e.code!=='ENOENT')throw e
      return null
    })
    const exists=await client.query("SELECT to_regclass('store_identity') IS NOT NULL AS bound")
    if(exists.rows[0].bound){
      const result=await client.query('SELECT id FROM store_identity')
      if(!current||result.rows[0]?.id!==current)throw new Error('目标数据库非空，与资料目录不匹配')
    }else{
      const used=await client.query("SELECT 1 FROM pg_tables WHERE schemaname=current_schema() LIMIT 1")
      if(current||used.rows.length)throw new Error('目标数据库非空或资料目录已绑定其他库')
      const id=randomUUID()
      await client.query('CREATE TABLE store_identity(id uuid PRIMARY KEY)')
      await client.query('INSERT INTO store_identity VALUES ($1)',[id])
    }
    await initialize({query,exec:sql=>client.query(sql)})
    if(!current){
      const result=await client.query('SELECT id FROM store_identity')
      await writeFile(marker,result.rows[0].id,{flag:'wx',mode:0o600})
    }
    await client.query('COMMIT')
  }catch(error){
    await client.end()
    throw error
  }
  // Keep the lock and each transaction on the same session.
  let tail=Promise.resolve()
  function serial<T>(work:()=>Promise<T>){
    const result=tail.then(work)
    tail=result.then(()=>{},()=>{})
    return result
  }
  async function query<T>(sql:string,args?:unknown[]){
    const result=await client.query(sql,args)
    return {rows:result.rows as T[]}
  }
  return {
    query:<T>(sql:string,args?:unknown[])=>serial(()=>query<T>(sql,args)),
    exec:sql=>serial(()=>client.query(sql)),
    close:()=>serial(()=>client.end()),
    transaction:work=>serial(async()=>{
      await client.query('BEGIN')
      try{
        const value=await work({query})
        await client.query('COMMIT')
        return value
      }catch(error){
        await client.query('ROLLBACK')
        throw error
      }
    })
  }
}
