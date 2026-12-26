import {configuredRelease} from './release'
import {configuredMirror} from './cos'
import { randomBytes } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { dataRoot } from './paths'
import { createApp } from './app'

async function start() {
  const password = randomBytes(12).toString('hex')
  const root=dataRoot()
  const container=process.argv.includes('--container')
  if(container)await writeFile('/tmp/store-password',password+'\n',{mode:0o600})
  const app = await createApp({root,password,web:true,release:configuredRelease(process.env),mirror:configuredMirror(process.env),postgres:process.env.STUDY_POSTGRES_URL})
  try{
    const url=await app.listen({host:container?'0.0.0.0':'127.0.0.1',port:3217})
    if(container)console.log('知栈工作台已启动')
    else console.log('知栈本机后台',url,'\n本次登录口令',password,'\n本机数据',root)
  }catch(error){
    await app.close()
    throw error
  }
  process.once('SIGINT',()=>app.close())
  process.once('SIGTERM',()=>app.close())
}
start().catch(error=>{ console.error(error); process.exitCode=1 })
