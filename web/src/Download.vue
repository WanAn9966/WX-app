<script setup lang="ts">
import {computed,onMounted,onUnmounted,ref} from 'vue'
import {Layers,RefreshCw,Download,ShieldCheck} from 'lucide-vue-next'
import QRCode from 'qrcode'

defineProps<{external?:boolean}>()
const id=ref(''),code=ref(''),qr=ref(''),filename=ref(''),message=ref('')
const state=ref('loading'), now=ref(Date.now()),expiry=ref(0)
const left=computed(()=>Math.max(0,Math.ceil((expiry.value-now.value)/1000)))
let timer:number
const path=()=>'/sessions/'+id.value
function stop(text:string){
  state.value='end'
  message.value=text
  window.clearInterval(timer)
}
async function tick(){
  now.value=Date.now()
  if(!['waiting','ready'].includes(state.value))return
  const current=id.value
  try{
    const res=await fetch(path())
    const data=await res.json()
    if(current!==id.value || !['waiting','ready'].includes(state.value))return
    if(!res.ok)return stop(data.message)
    state.value=data.state
    expiry.value=data.expires
    filename.value=data.filename
  }catch{if(id.value===current)stop('连接中断，请重新生成二维码')}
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
  stop('本次取件已取消')
  try{
    const res=await fetch(path()+'/cancel',{method:'POST'})
    if(!res.ok)throw new Error()
  }catch{message.value='无法确认取消，请刷新二维码'}
}
async function take(){
  window.clearInterval(timer)
  state.value='sending'
  try{
    const res=await fetch(path()+'/file',{method:'POST'})
    if(!res.ok)return stop((await res.json()).message)
    const link=document.createElement('a')
    link.href=URL.createObjectURL(await res.blob())
    link.download=filename.value
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),60000)
    stop('已交给浏览器下载，请在下载记录中核对文件')
  }catch{stop('传输中断，请重新授权')}
}
onMounted(refresh)
onUnmounted(()=>window.clearInterval(timer))
</script>
<template>
  <header><div class="wrap head"><div class="brand"><i><Layers/></i>知栈</div><span class="divider"></span>下载中心<span v-if="!external" class="local">本机测试</span></div></header>
  <main class="wrap">
    <section class="card pickup">
      <Transition name="switch" mode="out-in">
        <div :key="state">
          <template v-if="state==='waiting'">
            <h1>扫码下载资料</h1>
            <p v-if="external">在微信小程序「已购」中选择资料，点「电脑下载」后扫码。仅为自己的电脑授权。</p>
            <p v-else>在店主后台打开版本详情，选择「授权电脑下载」</p>
            <img :src="qr" alt="下载二维码">
            <div>校验码　<b class="digits">{{code}}</b></div>
            <p>{{left}} 秒后失效</p>
            <details v-if="!external"><summary>无法扫码？查看请求编号</summary><p class="request">{{id}}</p></details>
          </template>
          <template v-else-if="state==='ready'">
            <ShieldCheck class="approved"/><h1>已获得单次授权</h1><p>{{filename}}</p>
            <p>请在 {{left}} 秒内开始下载</p>
            <button class="primary" @click="take"><Download/>下载原件</button>
          </template>
          <h2 v-else>{{state==='end'?message:state==='sending'?'正在传输，请保持页面开启':'正在生成二维码'}}</h2>
        </div>
      </Transition>
      <div class="controls" v-if="state!=='loading' && state!=='sending'">
        <button class="plain" v-if="state!=='end'" @click="cancel">取消取件</button>
        <button class="secondary" @click="refresh"><RefreshCw/>刷新二维码</button>
      </div>
    </section>
  </main>
</template>
<style scoped>
.pickup{max-width:460px;margin:2vh auto;padding:32px 20px;text-align:center;overflow-wrap:anywhere}
.pickup h1{font-size:23px}
.pickup img{display:block;width:202px;margin:22px auto;border:1px solid var(--line);border-radius:14px}
.digits{font:700 24px monospace;letter-spacing:5px;color:#1747ce}
.controls{display:flex;justify-content:center;gap:8px;border-top:1px solid var(--line);padding-top:16px;margin-top:20px}
.primary{margin:20px auto}
.approved{width:54px;height:54px;color:var(--blue)}
.request{user-select:all;font-family:monospace}
</style>
