import {origin} from './config'

export const platform=()=>{
  const value=wx.getDeviceInfo().platform
  return value==='android'||value==='ios'?value:'unknown'
}
export const pickup=origin+'/?pickup'
export const kinds={project:'项目源码',interview:'面试题库',other:'其他资料'}
export const statuses={paid:'已支付',refunding:'退款中',refunded:'已退款',review:'正在复核',support:'暂不可下载',closed:'已关闭',pending:'待支付或确认',closing:'关单中'}

interface Product{
  id:string;versionId:string;title:string;tags:string[];kind:keyof typeof kinds;filename:string
  version:string;priceFen:number;bytes:number;audience:string;description:string;contents:string
  preview:string;environment:string;license:string;contact:string;purchasable:boolean
}
export interface Order{
  id:string;title:string;product:string;version:string;versionId:string;price:number;contact:string;license:string
  state:keyof typeof statuses;readable:boolean;reason:string|null;filename:string;platform:string;created:string
}

type Auth={token:string;expires:number}
let auth:Auth|undefined
let signingIn:Promise<Auth>|undefined
export const signedIn=()=>!!auth
class HttpError extends Error{
  constructor(readonly status:number,message:string){super(message)}
}
export function message(error:unknown){
  return error instanceof Error?error.message:'请检查网络连接后重试'
}
function send<T extends object>(url:string,data?:object,token?:string){
  return new Promise<T>((resolve,reject)=>{
    wx.request<T>({
      url:origin+url,method:data?'POST':'GET',data,timeout:10000,
      header:token?{Authorization:'Bearer '+token}:{},
      success:res=>{
        if(res.statusCode>=200&&res.statusCode<300)resolve(res.data)
        else{
          const body=res.data as {message?:string}
          reject(new HttpError(res.statusCode,body?.message||'服务暂时不可用，请稍后重试'))
        }
      },
      fail:()=>reject(new Error('连接失败，请检查网络后重试'))
    })
  })
}
async function login(){
  if(auth&&auth.expires>Date.now()+5000)return auth
  if(!signingIn){
    signingIn=new Promise<string>((resolve,reject)=>wx.login({
      success:res=>resolve(res.code),fail:()=>reject(new Error('微信登录失败，请稍后重试'))
    })).then(code=>send<Auth>('/wechat/login',{code})).then(result=>{
      if(!result.token||!Number.isFinite(result.expires))throw new Error('无法识别微信登录状态')
      return auth=result
    }).finally(()=>{signingIn=undefined})
  }
  return signingIn
}
export async function account<T extends object>(url:string,data?:object){
  for(let attempt=0;;attempt++){
    const session=await login()
    try{return await send<T>(url,data,session.token)}
    catch(error){
      if(!(error instanceof HttpError)||error.status!==401)throw error
      if(auth===session)auth=undefined
      if(attempt)throw error
    }
  }
}

export const money=(fen:number)=>(fen/100).toFixed(2)
export async function catalog(){
  return (await send<Product[]>('/catalog?platform='+platform())).map(item=>({
    ...item,price:money(item.priceFen),keywords:item.tags.join(' · '),
    size:item.bytes<1000000?Math.ceil(item.bytes/1000)+' KB':(item.bytes/1000000).toFixed(1)+' MB',
    format:item.filename.toLowerCase().endsWith('.zip')?'ZIP':'PDF',
    icon:({project:'CodeXml',interview:'BookOpen',other:'Database'})[item.kind]
  }))
}
export type Item=Awaited<ReturnType<typeof catalog>>[number]
export const orders=()=>account<Order[]>('/me/orders')
export const update=(id:string,action:'sync'|'cancel')=>account('/me/orders/'+encodeURIComponent(id)+'/'+action,{})
export const unsettled=(o:Order)=>['pending','closing','review','refunding'].includes(o.state)
export const activeOrder=(rows:Order[],product:string)=>rows.find(row=>row.product===product&&!['refunded','closed'].includes(row.state))
export async function syncOrders(id:string){
  let syncError:unknown
  try{await update(id,'sync')}catch(error){syncError=error}
  const rows=await orders()
  if(syncError&&!rows.some(row=>row.id===id&&(row.readable||!unsettled(row))))throw syncError
  return rows
}
export function canPay(){
  const device=platform()
  if(device==='unknown'||!wx.canIUse('requestVirtualPayment'))return false
  if(device==='android')return true
  const version=wx.getAppBaseInfo?.()?.version
  if(typeof version!=='string'||!/^\d+\.\d+\.\d+(?:\.\d+)*$/.test(version))return false
  const [major,minor,patch]=version.split('.').map(Number)
  return major>8||major===8&&(minor>0||patch>=68)
}
export function agree(title:string,content:string,confirmText:string){
  return new Promise<boolean>((resolve,reject)=>wx.showModal({
    title,content,confirmText,success:r=>resolve(r.confirm),fail:()=>reject(new Error('无法打开确认窗口'))
  }))
}
export async function purchase(item:Item,prior?:Order){
  if(!item.purchasable||!canPay())throw new Error('当前设备暂未开放购买')
  if(prior&&(prior.product!==item.id||prior.versionId!==item.versionId||prior.state!=='pending'||prior.platform!==platform()))
    throw new Error('订单已变更，请刷新后确认')
  const price=prior?prior.price:item.priceFen
  const versionId=prior?prior.versionId:item.versionId
  const version=prior?prior.version:item.version
  if(!await agree('确认购买 ¥'+money(price),item.title+' · v'+version+'\n'+(prior?prior.license:item.license)+'\n只含购买时的版本，需电脑扫码下载','确认购买'))return
  if(!prior){
    const previous=activeOrder(await orders(),item.id)
    if(previous){
      if(previous.readable)return previous
      throw new Error('请先核对已有订单 '+previous.id+'，请勿重复支付')
    }
  }
  const {id,payment}=await account<{id:string;payment:WechatMiniprogram.RequestVirtualPaymentOption}>('/me/orders',{
    product:item.id,versionId,price,platform:platform(),...(prior?{orderId:prior.id}:{})
  })
  if(prior&&prior.id!==id)throw new Error('订单已变更，请刷新后确认')
  try{
    await new Promise<void>(resolve=>wx.requestVirtualPayment({...payment,success:()=>resolve(),fail:()=>resolve()}))
    for(let attempt=0;attempt<4;attempt++){
      if(attempt)await new Promise<void>(done=>setTimeout(done,1800))
      const row=(await syncOrders(id)).find(r=>r.id===id)
      if(row&&(row.readable||!unsettled(row)))return row
    }
  }catch(error){throw new Error('订单 '+id+' 待核对，请勿重复支付。'+message(error))}
  throw new Error('订单 '+id+' 正在确认付款，请勿重复支付，可在全部订单中刷新')
}
