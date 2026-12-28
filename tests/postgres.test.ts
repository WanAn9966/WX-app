import {createHash,randomUUID} from 'node:crypto'
import {catalog} from '../api/src/catalog'
import {readFile,writeFile} from 'node:fs/promises'
import {Client} from 'pg'
import {it,expect,vi} from 'vitest'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {seed} from './order-sample'
import {openStore} from '../api/src/database'
import {backup,restore} from '../api/src/backup'
import {downloads} from '../api/src/downloads'
import {orderBook} from '../api/src/orders'
import {createApp} from '../api/src/app'

const url=process.env.STUDY_TEST_PG
it.skipIf(!url)('独立 PostgreSQL 从本机快照迁入，核对授权和订单，再迁回本机',async()=>{
  const root=await mkdtemp(join(tmpdir(),'study-pg-'))
  const pg=join(root,'remote')
  try{
    await seed(root)
    await backup(root,join(root,'before'))
    const manifest=join(root,'before','snapshot.json')
    const hash=join(root,'before','snapshot.sha256')
    const data=await readFile(manifest,'utf8')
    const damaged=JSON.parse(data)
    damaged.orders[0].price=-1
    async function writeSnapshot(value:string){
      await writeFile(manifest,value)
      await writeFile(hash,createHash('sha256').update(value).digest('hex'))
    }
    await writeSnapshot(JSON.stringify(damaged))
    await expect(restore(join(root,'before'),pg,url)).rejects.toThrow(/price/)
    await writeSnapshot(data)
    const query=Client.prototype.query
    const spy=vi.spyOn(Client.prototype,'query').mockImplementation(function(this:Client,...args:unknown[]){
      const result=Reflect.apply(query,this,args)
      if(args[0]==='COMMIT')return Promise.resolve(result).then(()=>{throw new Error('lost acknowledgement')})
      return result
    })
    try{
      await expect(restore(join(root,'before'),pg,url)).rejects.toThrow(/提交结果/)
    }finally{spy.mockRestore()}
    const store=await openStore(pg,url)
    try{
      expect((await store.db.query<{name:string}>('SELECT current_database() AS name')).rows[0].name).toBe(new URL(url!).pathname.slice(1))
      await expect(openStore(join(root,'second'),url)).rejects.toThrow(/使用中/)
      const items=catalog(store.db,join(pg,'objects'))
      const draft={...(await items.list())[0].meta,draftId:randomUUID(),replacing:true}
      const first=await items.create(draft)
      expect(await items.create(draft)).toMatchObject({...first,reused:true})
      await items.change(first.id,'edit',draft)
      await expect(items.create(draft)).rejects.toMatchObject({statusCode:409})
      const sessions=downloads(store.db)
      const session=await sessions.create('browser')
      await sessions.confirm(session.id,session.code,'DEMO-101','alice')
      expect(await sessions.claim(session.id,'browser')).toBe('a')
      await sessions.start(session.id)
      await sessions.finish(session.id,true)
      await store.db.query("UPDATE versions SET state='preview',shown_at=now() WHERE id='a'")
      const book=orderBook(store.db)
      const buy=()=>book.checkout('new','java','android')
      const orders=await Promise.all([buy(),buy()])
      expect(orders[0].id).toBe(orders[1].id)
      await expect(store.db.transaction(async tx=>{
        await tx.query("UPDATE orders SET price=1")
        throw new Error('rollback')
      })).rejects.toThrow('rollback')
      expect((await buy()).price).toBe(2990)
    }finally{await store.close()}
    await expect(restore(join(root,'before'),join(root,'overwrite'),url)).rejects.toThrow(/非空/)
    await backup(pg,join(root,'after'),url)
    const local=join(root,'local')
    await restore(join(root,'after'),local)
    for(const [dir,connection] of [[pg,url],[local,undefined]] as const){
      const app=await createApp({root:dir,password:'test',postgres:connection,identify:async()=>'alice'})
      try{
        const rows=(await app.inject('/me/orders')).json()
        expect(rows[0].downloads).toHaveLength(2)
        expect((await app.inject('/catalog')).json()[0].title).toBe('Java 面试题集')
      }finally{await app.close()}
    }
  }finally{await rm(root,{recursive:true,force:true})}
},90000)
