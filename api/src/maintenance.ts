import {resolve} from 'node:path'
import {backup,restore} from './backup'
import {dataRoot} from './paths'

async function main(){
  const [action,source,target,...extra]=process.argv.slice(2)
  if(action==='backup'&&source&&!target){
    await backup(dataRoot(),resolve(source),process.env.STUDY_POSTGRES_URL)
    console.log('备份完成',resolve(source))
  }else if(action==='restore'&&source&&target&&!extra.length){
    await restore(resolve(source),resolve(target),process.env.STUDY_POSTGRES_URL)
    console.log('已恢复到新目录',resolve(target))
  }else throw new Error('用法 npm run backup -- 新目录 或 npm run restore -- 备份目录 新目录')
}
main().catch(error=>{console.error(error.message);process.exitCode=1})
