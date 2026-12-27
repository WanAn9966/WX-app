import {expect,it} from 'vitest'
import {createHash} from 'node:crypto'
import {mkdir,mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {seed} from './order-sample'
import {createApp} from '../api/src/app'
import {backup,restore} from '../api/src/backup'

it('原件损坏时清理本次未完成的备份，修复后可以原路径重试且不覆盖已有备份',async()=>{
  const base=await mkdtemp(join(tmpdir(),'study-backup-'))
  const root=join(base,'source'),copy=join(base,'backup')
  try{
    await mkdir(root)
    await seed(root)
    const [hash]=await readdir(join(root,'objects'))
    const path=join(root,'objects',hash)
    const original=await readFile(path)
    await writeFile(path,'damaged')
    await expect(backup(root,copy)).rejects.toThrow(/损坏/)
    expect(await readdir(base)).not.toContain('backup')
    await writeFile(path,original)
    await backup(root,copy)
    const manifest=await readFile(join(copy,'snapshot.json'),'utf8')
    await expect(backup(root,copy)).rejects.toMatchObject({code:'EEXIST'})
    expect(await readFile(join(copy,'snapshot.json'),'utf8')).toEqual(manifest)
  }finally{await rm(base,{recursive:true,force:true})}
},90000)

it('恢复时拒绝缺少原件信息的展示版本，并逐一核对共用原件的字节数',async()=>{
  const base=await mkdtemp(join(tmpdir(),'study-backup-'))
  const copy=join(base,'backup'),dest=join(base,'restored')
  try{
    await seed(base)
    await backup(base,copy)
    const snapshot=JSON.parse(await readFile(join(copy,'snapshot.json'),'utf8'))
    const first=snapshot.versions[0]
    const version={...first,id:'new',product:'new',state:'preview',shown_at:first.created_at}
    snapshot.versions.push(version)
    async function writeSnapshot(){
      const data=JSON.stringify(snapshot)
      await writeFile(join(copy,'snapshot.json'),data)
      await writeFile(join(copy,'snapshot.sha256'),createHash('sha256').update(data).digest('hex'))
    }
    for(const [file,message] of [[null,/原件/],[{...first.file,filename:''},/原件/],[{...first.file,bytes:first.file.bytes+1},/大小/]] as const){
      version.file=file
      await writeSnapshot()
      await expect(restore(copy,dest)).rejects.toThrow(message)
      expect(await readdir(base)).not.toContain('restored')
    }
    Object.assign(version,{state:'draft',file:null,shown_at:null})
    await writeSnapshot()
    await restore(copy,dest)
  }finally{await rm(base,{recursive:true,force:true})}
},90000)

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
