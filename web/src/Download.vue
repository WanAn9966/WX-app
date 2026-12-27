<script setup lang="ts">
import {computed,onMounted,onUnmounted,ref} from 'vue'
import {Layers,RefreshCw,Download,ShieldCheck,ChevronDown} from 'lucide-vue-next'
import QRCode from 'qrcode'

const props=defineProps<{external?:boolean}>()
const id=ref(''),code=ref(''),qr=ref(''),message=ref('')
const file=ref<{filename:string;bytes:number}>()
const size=(n:number)=>n<1000000?Math.ceil(n/1000)+' KB':(n/1000000).toFixed(1)+' MB'
const state=ref('loading'), now=ref(Date.now()),expiry=ref(0)
const left=computed(()=>Math.max(0,Math.ceil((expiry.value-now.value)/1000)))
let timer:number
let polling:string|undefined
const path=()=>'/sessions/'+id.value
function requestError(status:number,detail:string){
  if(props.external){
    if(status===409)return '原件暂不可用，请凭订单号联系店主'
    if(status>=500)return '取件服务暂不可用，请刷新二维码后重试'
  }
  return detail
}
function stop(text:string,result:'error'|'cancelled'|'sent'='error'){
  state.value=result
  message.value=text
  window.clearInterval(timer)
}
async function tick(){
  now.value=Date.now()
  const current=id.value
  const active=()=>current===id.value && ['waiting','ready'].includes(state.value)
  if(!active()||polling===current)return
  polling=current
  try{
    const res=await fetch(path())
    const data=await res.json()
    if(!active())return
    if(!res.ok)return stop(requestError(res.status,data.message))
    if(data.state==='ready'){
      if(!data.filename||!Number.isSafeInteger(data.bytes)||data.bytes<1)return stop('原件信息不完整，请联系店主')
      file.value={filename:data.filename,bytes:data.bytes}
    }
    state.value=data.state
    expiry.value=data.expires
  }catch{if(active())stop('连接中断，请重新生成二维码')}
  finally{if(polling===current)polling=undefined}
}
async function refresh(){
  window.clearInterval(timer)
  state.value='loading'
  id.value=''
  try{
    const res=await fetch('/sessions',{method:'POST'})
    if(!res.ok)throw new Error()
    const data=await res.json()
    id.value=data.id
    code.value=data.code
    expiry.value=data.expires
    now.value=Date.now()
    qr.value=await QRCode.toDataURL('zhizhan:'+id.value,{width:420,margin:3,color:{dark:'#10224a'}})
    state.value='waiting'
    timer=window.setInterval(tick,1000)
  }catch{stop('无法生成二维码，请检查网络后重试')}
}
async function cancel(){
  const current=id.value
  window.clearInterval(timer)
  state.value='cancelling'
  message.value='正在取消取件'
  try{
    const res=await fetch(path()+'/cancel',{method:'POST',signal:AbortSignal.timeout(10000)})
    if(!res.ok)throw new Error()
    if(current===id.value)stop('本次取件已取消','cancelled')
  }catch{if(current===id.value)stop('无法确认取消，请刷新二维码')}
}
async function take(){
  if(state.value!=='ready'||!file.value)return
  window.clearInterval(timer)
  state.value='sending'
  try{
    const res=await fetch(path()+'/file',{method:'POST'})
    if(!res.ok)return stop(requestError(res.status,(await res.json()).message))
    const blob=await res.blob()
    if(blob.size!==file.value.bytes)return stop('传输中断，请重新授权')
    const link=document.createElement('a')
    link.href=URL.createObjectURL(blob)
    link.download=file.value.filename
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),60000)
    stop('已交给浏览器下载，请在下载记录中核对文件','sent')
  }catch{stop('传输中断，请重新授权')}
}
onMounted(refresh)
onUnmounted(()=>window.clearInterval(timer))
</script>
<template>
  <header><div class="wrap head"><div class="brand"><i><Layers/></i>程序员藏宝阁</div>
    <span class="divider"></span><span class="head-context">下载中心</span><span v-if="!external" class="local">本机测试</span>
  </div></header>
  <main class="wrap">
    <section class="card pickup">
      <Transition name="switch" mode="out-in">
        <div :key="state">
          <template v-if="state==='waiting'">
            <h1>扫码下载资料</h1>
            <p v-if="external">在微信小程序「已购」里选择资料，点「电脑下载」扫码。核对资料后输入下方四位码，仅授权自己的电脑。</p>
            <p v-else>在店主工作台打开版本详情，选择「授权电脑下载」，扫描下方二维码或粘贴请求编号。</p>
            <img :src="qr" width="202" height="202" alt="下载二维码">
            <div class="verification">四位校验码<b class="digits">{{code}}</b></div>
            <p role="timer">二维码将在 {{left}} 秒后失效</p>
            <details v-if="!external"><summary>无法扫码？查看请求编号<ChevronDown/></summary><p class="request">{{id}}</p></details>
          </template>
          <template v-else-if="state==='ready' && file">
            <ShieldCheck class="approved"/><div role="status"><h1>已获得单次授权</h1></div>
            <p class="filename">{{file.filename}}</p><p>{{size(file.bytes)}}</p>
            <button class="primary" @click="take"><Download/>下载原件</button>
            <p role="timer">请在 {{left}} 秒内开始下载</p>
          </template>
          <h2 v-else-if="state==='error'" role="alert">{{message}}</h2>
          <h2 v-else role="status">{{state==='loading'?'正在生成二维码':state==='sending'?'正在传输，请保持页面开启':message}}</h2>
        </div>
      </Transition>
      <div class="controls" v-if="state!=='loading' && state!=='sending' && state!=='cancelling'">
        <button class="plain" v-if="state==='waiting'||state==='ready'" @click="cancel">取消取件</button>
        <button class="secondary" @click="refresh"><RefreshCw/>刷新二维码</button>
      </div>
    </section>
  </main>
</template>
<style scoped>
.pickup{max-width:460px;margin:2vh auto;padding:28px 24px 20px;text-align:center;overflow-wrap:anywhere}
.pickup h1{font-size:23px}
.pickup h1+p,.pickup .filename{margin:10px auto 0;max-width:25em;line-height:1.7;text-wrap:pretty}
.pickup img{display:block;max-width:100%;height:auto;margin:20px auto 14px;border:1px solid var(--line);border-radius:14px}
.verification,.controls,summary{display:flex;align-items:center;justify-content:center;gap:10px}
.digits{font:700 24px monospace;letter-spacing:5px;color:#1747ce}
.controls{flex-wrap:wrap;border-top:1px solid var(--line);padding-top:16px;margin-top:16px}
.primary{margin:20px auto 10px;min-width:180px}
.approved{width:44px;height:44px;color:var(--blue);margin-bottom:10px}
.filename{font-weight:600;color:#141e34;font-size:16px}
.request{user-select:all;font-family:monospace;color:#141e34}
summary svg{transition:transform .18s}
details[open] svg{transform:rotate(180deg)}
[role=alert]{color:#b12727}
@media(max-width:450px){.pickup{margin:0 auto;padding:20px 16px 16px}}
</style>
