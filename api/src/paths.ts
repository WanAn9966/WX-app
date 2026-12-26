import {homedir} from 'node:os'
import {isAbsolute,join} from 'node:path'

export function dataRoot(){
  const path=process.env.STUDY_DATA_DIR
  if(path===undefined)return join(homedir(),'.study-store','local')
  if(!isAbsolute(path))throw new Error('STUDY_DATA_DIR 必须为绝对路径')
  return path
}
