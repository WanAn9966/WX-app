import {copyFileSync,existsSync,mkdirSync,mkdtempSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import ts from 'typescript'

const root=fileURLToPath(new URL('../release-mini/',import.meta.url))
export function buildMini(out,env){
  const appid=env.STUDY_WECHAT_APP_ID
  if(!/^wx[0-9a-f]{16}$/.test(appid))throw Error('请设置已注册的 STUDY_WECHAT_APP_ID')
  const origin=env.STUDY_PUBLIC_ORIGIN
  if(!origin||origin.length>'https://'.length+253||
    !/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(origin)||new URL(origin).origin!==origin)
    throw Error('STUDY_PUBLIC_ORIGIN 需为 HTTPS 域名，不含路径、端口或末尾斜线')
  const dir=dirname(out)
  mkdirSync(dir,{recursive:true})
  const stage=mkdtempSync(join(dir,'.mini-'))
  try{
    const app=JSON.parse(readFileSync(join(root,'app.json'),'utf8'))
    const json=(file,data)=>writeFileSync(join(stage,file),JSON.stringify(data,null,2))
    json('project.config.json',{appid,projectname:'study-store',compileType:'miniprogram',miniprogramRoot:'./',setting:{es6:true,minified:true,urlCheck:true}})
    writeFileSync(join(stage,'config.js'),'exports.origin='+JSON.stringify(origin))
    const copy=file=>copyFileSync(join(root,file),join(stage,file))
    for(const file of ['app.json','app.wxss','sitemap.json','NOTICE'])copy(file)
    copy('app.js')
    mkdirSync(join(stage,'assets'))
    for(const icon of ['BookMarked','BookMarked-on','Store','Store-on','CodeXml','Database','BookOpen','ScanLine','Search','MonitorCheck','CircleCheck'])copy('assets/'+icon+'.png')
    for(const path of ['client',...app.pages]){
      mkdirSync(dirname(join(stage,path)),{recursive:true})
      const {outputText}=ts.transpileModule(readFileSync(join(root,path+'.ts'),'utf8'),{
        compilerOptions:{target:ts.ScriptTarget.ES2019,module:ts.ModuleKind.CommonJS}
      })
      writeFileSync(join(stage,path+'.js'),outputText)
      if(path!=='client'){
        for(const ext of ['.json','.wxml'])copy(path+ext)
        if(existsSync(join(root,path+'.wxss')))copy(path+'.wxss')
      }
    }
    if(existsSync(out)){
      const project=JSON.parse(readFileSync(join(out,'project.config.json'),'utf8'))
      if(project.projectname!=='study-store')throw Error('输出目录已有其他项目')
      rmSync(out,{recursive:true})
    }
    renameSync(stage,out)
  }finally{rmSync(stage,{recursive:true,force:true})}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  buildMini(resolve(root,'../dist/mini'),process.env)
  console.log('已生成 dist/mini，请用微信开发者工具导入')
}
