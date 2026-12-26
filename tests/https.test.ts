import {expect,it} from 'vitest'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {request} from 'node:https'

const session='a'.repeat(32)
const order=randomUUID()
const readable=['/catalog','/sessions/'+session,'/assets/pickup-example.js','/assets/pickup-2.css']
const writable=['/wechat/login','/me/orders','/me/orders/'+order+'/sync','/me/orders/'+order+'/cancel',
  '/me/downloads/'+session+'/confirm','/sessions','/sessions/'+session+'/file','/sessions/'+session+'/cancel']
const privatePaths=['/login','/logout','/owner','/owner/items','/owner/orders','/owner/drafts','/assets/index-x.js',
  '/owner/downloads/'+session+'/confirm','/sessions/bad/file','/assets/../owner/items','/api/db','/.env']

it('HTTPS 仅转发买家和取件路由，店主管理路径始终不匹配',()=>{
  const config=readFileSync('ops/Caddyfile','utf8')
  const route=(name:string)=>{
    const line=config.split('\n').find(l=>l.trim().startsWith('path_regexp '+name+' '))
    if(!line)throw new Error('缺少路由 '+name)
    return new RegExp(line.trim().split(' ')[2])
  }
  const read=route('read'),write=route('write')
  for(const path of [...readable,'/me/orders'])expect(read.test(path),path).toBe(true)
  for(const path of writable)expect(write.test(path),path).toBe(true)
  for(const path of [...privatePaths,...readable])expect(write.test(path),path).toBe(false)
  for(const path of [...privatePaths,...writable.filter(p=>p!=='/me/orders')])expect(read.test(path),path).toBe(false)
})

it.skipIf(process.env.STUDY_HTTPS_DOCKER!=='1')('Caddy 使用本地测试证书保留 Host 和 HTTPS，拒绝后台访问',async()=>{
  const docker=(...args:string[])=>execFileSync('docker',args,{encoding:'utf8',timeout:30000}).trim()
  const config=JSON.parse(execFileSync('docker',['compose','-f','compose.yaml','-f','compose.https.yaml','config','--format','json'],{
    encoding:'utf8',env:{...process.env,STUDY_PUBLIC_ORIGIN:'https://shop.example.com',STUDY_WECHAT_SECRET:'test-only'}
  }))
  expect(config.services.gateway.environment).toEqual({STUDY_PUBLIC_ORIGIN:'https://shop.example.com'})
  expect(config.services.store.environment.STUDY_WECHAT_SECRET).toBe('test-only')
  expect(config.services.store.ports).toMatchObject([{host_ip:'127.0.0.1',target:3217}])
  const network='study-https-'+randomUUID()
  const backend=network+'-backend',gateway=network+'-gateway'
  const echo=`require('node:http').createServer((req,res)=>{
    res.end(JSON.stringify({path:req.url,host:req.headers.host,protocol:req.headers['x-forwarded-proto'],origin:req.headers.origin}))
  }).listen(3217)`
  docker('network','create',network)
  try{
    docker('run','--rm','-d','--name',backend,'--network',network,'--network-alias','store','node:22-bookworm-slim','node','-e',echo)
    docker('run','--rm','-d','--name',gateway,'--network',network,'-p','127.0.0.1::443',
      '-e','STUDY_PUBLIC_ORIGIN=https://localhost','-v',resolve('ops/Caddyfile')+':/etc/caddy/Caddyfile:ro','caddy:2-alpine')
    const port=Number(docker('port',gateway,'443/tcp').split(':').at(-1))
    await expect.poll(()=>docker('exec',gateway,'sh','-c','test -s /data/caddy/pki/authorities/local/root.crt && echo ok || echo wait')).toBe('ok')
    const ca=docker('exec',gateway,'cat','/data/caddy/pki/authorities/local/root.crt')
    const call=(method:string,path:string,origin?:string)=>new Promise<{status?:number;body:string}>((ok,fail)=>{
      request({hostname:'127.0.0.1',port,servername:'localhost',ca,method,path,
        headers:{Host:'localhost','X-Forwarded-Proto':'http',...(origin?{Origin:origin}:{})}},res=>{
        let body=''
        res.on('data',part=>body+=part)
        res.on('end',()=>ok({status:res.statusCode,body}))
      }).on('error',fail).end()
    })
    await expect.poll(async()=> (await call('GET','/')).status).toBe(200)
    for(const path of ['/','/?pickup','/index.html']){
      expect(JSON.parse((await call('GET',path)).body)).toMatchObject({host:'localhost',path:'/?pickup',protocol:'https'})
    }
    for(const path of [...readable,'/me/orders','/catalog?platform=android']){
      expect(JSON.parse((await call('GET',path)).body)).toEqual({host:'localhost',path,protocol:'https'})
    }
    for(const path of writable){
      expect(JSON.parse((await call('POST',path,'https://localhost')).body)).toMatchObject({path,origin:'https://localhost'})
    }
    for(const path of privatePaths)for(const method of ['GET','POST'])expect((await call(method,path)).status,path).toBe(404)
    expect((await call('PUT','/me/orders')).status).toBe(404)
    expect((await call('GET','/wechat/login')).status).toBe(404)
  }finally{
    docker('rm','-f',gateway,backend)
    docker('network','rm',network)
  }
},90000)
