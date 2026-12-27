import {it,expect} from 'vitest'
import {createServer} from 'node:http'
import {mkdtemp,readFile,rm,rmdir,writeFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import COS from 'cos-nodejs-sdk-v5'
import {cosMirror,configuredMirror} from '../api/src/cos'

it('配置不完整时停止启动，未启用时不连接云端',()=>{
  expect(configuredMirror({})).toBeUndefined()
  expect(()=>configuredMirror({STUDY_COS_REGION:'ap-guangzhou'})).toThrow()
})
it('腾讯云 SDK 向本机测试端点写入私有原件，恢复时拒绝错误内容',async()=>{
  const root=await mkdtemp(join(tmpdir(),'study-cos-'))
  const bytes=Buffer.from('sample')
  const file={sha256:createHash('sha256').update(bytes).digest('hex'),filename:'example.zip',bytes:bytes.length}
  const path=join(root,file.sha256)
  let content:Buffer=Buffer.alloc(0)
  let acl:string|undefined,key:string|undefined
  const server=createServer(async(req,res)=>{
    if(req.method==='PUT'){
      acl=String(req.headers['x-cos-acl'])
      key=req.url
      const chunks=[]
      for await(const chunk of req)chunks.push(chunk)
      content=Buffer.concat(chunks)
      res.end()
    }else res.end(content)
  })
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve))
  try{
    const address=server.address()
    if(!address||typeof address==='string')throw Error()
    const client=new COS({SecretId:'test',SecretKey:'test',Domain:'127.0.0.1:'+address.port,Protocol:'http:'})
    const mirror=cosMirror(client,'test-1250000000','ap-guangzhou')
    await writeFile(path,bytes)
    await mirror.put(root,file)
    expect(acl).toBe('private')
    expect(key).toContain('originals/'+file.sha256)
    expect(content).toEqual(bytes)
    await rm(path)
    await rmdir(root)
    await mirror.recover(root,file)
    expect(await readFile(path)).toEqual(bytes)
    content=Buffer.from('broken')
    await expect(mirror.recover(root,file)).rejects.toThrow(/损坏/)
    expect(await readFile(path)).toEqual(bytes)
  }finally{server.close();await rm(root,{recursive:true,force:true})}
},15000)
