import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createApp } from './app'

async function start() {
  const password = randomBytes(12).toString('hex')
  const root = join(homedir(),'.study-store','local')
  const app = await createApp({root,password,web:true})
  const url = await app.listen({host:'127.0.0.1',port:3217})
  console.log('知栈本机后台', url, '\n本次登录口令',password,'\n本机数据',root)
  process.once('SIGINT',()=>app.close())
  process.once('SIGTERM',()=>app.close())
}
start().catch(error=>{ console.error(error); process.exitCode=1 })
