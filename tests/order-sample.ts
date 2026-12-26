import {PGlite} from '@electric-sql/pglite'
import {join} from 'node:path'
import {Readable} from 'node:stream'
import {save} from '../api/src/storage'
import {zipSync} from 'fflate'
import {mkdir,readFile} from 'node:fs/promises'

export async function seed(root:string){
  const db=await PGlite.create(join(root,'db'))
  try{
    for(const name of ['001_catalog','002_orders','003_sessions'])
      await db.exec(await readFile('api/db/'+name+'.sql','utf8'))
    await db.exec(`
      INSERT INTO versions(id,product,meta,state) VALUES
        ('a','java','{"title":"Java 面试题集","version":"1.0","kind":"interview","tags":[],"priceFen":2990}','offline'),
        ('b','store','{"title":"校园商城源码","version":"2.1","kind":"project","tags":[],"priceFen":5900}','blocked');
      INSERT INTO orders(id,buyer,product,version_id,price,license,platform,state,needs_review) VALUES
        ('DEMO-101','alice','java','a',2990,'个人学习','android','paid',false),
        ('DEMO-102','bob','java','a',1990,'个人学习','android','refunded',false),
        ('DEMO-103','bob','store','b',5900,'个人学习','android','paid',false),
        ('DEMO-104','eve','java','a',2990,'个人学习','ios','closed',true);
      INSERT INTO order_events(id,order_id,data) VALUES
        ('1','DEMO-101','{"kind":"paid","transaction":"secret"}'),
        ('2','DEMO-102','{"kind":"refunded"}');
      INSERT INTO downloads(id,browser,code,expires,version_id,order_id,state,requested)
        VALUES ('x','secret','1234',1,'a','DEMO-101','finished',now())`)
    const dir=join(root,'objects')
    await mkdir(dir)
    for(const [id,title] of [['a','Java 面试题集'],['b','校园商城源码']]){
      const bytes=Buffer.from(zipSync({'demo.txt':Buffer.from(title)}))
      const file=await save(dir,title+'.zip',Readable.from(bytes),bytes.length)
      await db.query('UPDATE versions SET file=$1,meta=meta || $2::jsonb WHERE id=$3',[file,{
        audience:'学习者',description:'本机演示资料',contents:'示例文本',preview:title,
        license:'个人学习',contact:'演示店主',environment:'解压软件',approved:true
      },id])
    }
  }finally{await db.close()}
}
