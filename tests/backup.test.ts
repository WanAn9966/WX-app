import {expect,it} from 'vitest'
import {mkdir,mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {seed} from './order-sample'
import {createApp} from '../api/src/app'
import {backup,restore} from '../api/src/backup'

it('停机备份恢复原件和订单，清除授权，拒绝损坏或覆盖',async()=>{
  const base=await mkdtemp(join(tmpdir(),'study-backup-'))
  const root=join(base,'source'),copy=join(base,'backup'),dest=join(base,'restored')
  const password='local'
  try{
    await mkdir(root)
    await seed(root)
    const app=await createApp({root,password})
    const opened=await app.inject({method:'POST',url:'/sessions'})
    const cookie=String(opened.headers['set-cookie']).split(';')[0]
    try{
      await expect(backup(root,copy)).rejects.toThrow(/使用中/)
      await expect(createApp({root,password})).rejects.toThrow(/使用中/)
    }finally{await app.close()}
    await backup(root,copy)
    const manifest=await readFile(join(copy,'snapshot.json'),'utf8')
    expect(manifest).not.toContain(opened.json().id)
    expect(manifest).not.toContain('"browser":"secret"')
    await expect(restore(copy,root)).rejects.toThrow()
    await restore(copy,dest)
    const restored=await createApp({root:dest,password})
    try{
      expect((await restored.inject({url:'/sessions/'+opened.json().id,headers:{cookie}})).statusCode).toBe(403)
      const login=await restored.inject({url:'/login',method:'POST',payload:{password}})
      const headers={cookie:String(login.headers['set-cookie']).split(';')[0]}
      const orders=(await restored.inject({url:'/owner/orders',headers})).json()
      expect(orders).toHaveLength(4)
      expect(orders.find((o:any)=>o.id==='DEMO-101')).toMatchObject({events:[{kind:'paid'}],downloads:[{state:'finished'}]})
      const file=await restored.inject({url:'/owner/a/file',headers})
      const item=(await restored.inject({url:'/owner/items',headers})).json().find((v:any)=>v.id==='a')
      expect(file.rawPayload).toEqual(await readFile(join(root,'objects',item.file.sha256)))
    }finally{await restored.close()}
    const [hash]=await readdir(join(copy,'objects'))
    await writeFile(join(copy,'objects',hash),'damaged')
    await expect(restore(copy,join(base,'broken'))).rejects.toThrow(/损坏/)
    expect(await readdir(base)).not.toContain('broken')
    await writeFile(join(copy,'snapshot.json'),manifest+' ')
    await expect(restore(copy,join(base,'corrupt'))).rejects.toThrow(/校验/)
  }finally{await rm(base,{recursive:true,force:true})}
},90000)
