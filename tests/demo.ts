import {randomBytes} from 'node:crypto'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createApp} from '../api/src/app'
import {seed} from './order-sample'

async function start(){
  const root=await mkdtemp(join(tmpdir(),'study-orders-demo-'))
  await seed(root)
  const password=randomBytes(12).toString('hex')
  const accounts=new Map(['alice','bob'].map(name=>['Bearer '+randomBytes(16).toString('hex'),name]))
  const app=await createApp({root,password,web:true,identify:async req=>{
    const token=req.headers.authorization
    return token?accounts.get(token):undefined
  }})
  const url=await app.listen({host:'127.0.0.1',port:0})
  console.log('临时演示，勿上传真实资料',url,'\n本次登录口令',password)
  for(const [token,name] of accounts)
    console.log(name==='alice'?'已购买家连接码':'退款和停发买家连接码',new URL(url).port+':'+token.slice(7))
  async function stop(){
    await app.close()
    await rm(root,{recursive:true,force:true})
  }
  process.once('SIGINT',stop)
  process.once('SIGTERM',stop)
}
start().catch(error=>{console.error(error);process.exitCode=1})
