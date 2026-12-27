import COS from 'cos-nodejs-sdk-v5'
import {createReadStream,createWriteStream} from 'node:fs'
import {mkdir,mkdtemp,rename,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {verify,type Original} from './storage'

export function configuredMirror(env:NodeJS.ProcessEnv){
  const {STUDY_COS_BUCKET:bucket,STUDY_COS_REGION:region,STUDY_COS_SECRET_ID:SecretId,STUDY_COS_SECRET_KEY:SecretKey}=env
  if([bucket,region,SecretId,SecretKey].every(v=>v===undefined))return
  if(!bucket||!region||!SecretId||!SecretKey||!/^([a-z0-9-]+)-\d+$/.test(bucket)||!/^[a-z]+-[a-z0-9-]+$/.test(region))
    throw new Error('COS 配置不完整或格式错误')
  return cosMirror(new COS({SecretId,SecretKey,Protocol:'https:'}),bucket,region)
}

export type Mirror=ReturnType<typeof cosMirror>
export function cosMirror(client:COS,Bucket:string,Region:string){
  function object(file:Original){
    if(!/^[a-f0-9]{64}$/.test(file.sha256))throw new Error('原件编号错误')
    return {Bucket,Region,Key:'originals/'+file.sha256}
  }
  return {
    async put(dir:string,file:Original){
      const params=object(file)
      const Body=createReadStream(join(dir,file.sha256))
      try{
        await client.putObject({...params,Body,ACL:'private',ContentLength:file.bytes})
      }finally{Body.destroy()}
    },
    async recover(dir:string,file:Original){
      const params=object(file)
      await mkdir(dir,{recursive:true,mode:0o700})
      const staging=await mkdtemp(join(dir,'recover-'))
      const Output=createWriteStream(join(staging,file.sha256),{mode:0o600})
      try{
        await client.getObject({...params,Output})
        const path=await verify(staging,file)
        await rename(path,join(dir,file.sha256))
      }finally{
        Output.destroy()
        await rm(staging,{recursive:true,force:true})
      }
    }
  }
}
