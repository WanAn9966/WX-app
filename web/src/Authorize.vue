<script setup lang="ts">
import {ref} from 'vue'
import {ChevronDown,ExternalLink} from 'lucide-vue-next'
import jsQR from 'jsqr'
const props=defineProps<{version:string;name:string}>()
const id=ref(''),code=ref(''),message=ref(''),error=ref('')
const busy=ref<'scan'|'confirm'|'history'>()
const states={sending:'传输中',finished:'传输已结束',interrupted:'传输中断'}
type RecordRow={requested:string;state:keyof typeof states;version_id:string}
const records=ref<RecordRow[]>([])
async function scan(event:Event){
  const input=event.target as HTMLInputElement
  const file=input.files?.[0]
  if(!file)return
  id.value=code.value=message.value=error.value=''
  busy.value='scan'
  try{
    const bitmap=await createImageBitmap(file)
    const canvas=document.createElement('canvas')
    const scale=Math.min(1,2048/Math.max(bitmap.width,bitmap.height))
    canvas.width=bitmap.width*scale
    canvas.height=bitmap.height*scale
    const context=canvas.getContext('2d')!
    context.drawImage(bitmap,0,0,canvas.width,canvas.height)
    bitmap.close()
    const image=context.getImageData(0,0,canvas.width,canvas.height)
    const data=jsQR(image.data,image.width,image.height)?.data
    if(!data || !/^zhizhan:[a-f0-9]{32}$/.test(data))throw new Error()
    id.value=data.slice(8)
    message.value='已识别，请核对电脑上的四位码'
  }catch{error.value='识别失败，请裁剪二维码图片后重试，或粘贴请求编号'}
  finally{busy.value=undefined;input.value=''}
}
async function confirm(){
  message.value=error.value=''
  busy.value='confirm'
  try{
    const res=await fetch('/owner/downloads/'+id.value+'/confirm',{
      method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({version:props.version,code:code.value})
    })
    if(!res.ok){error.value=(await res.json()).message;return}
    id.value=code.value=''
    message.value='已授权，请在生成二维码的窗口下载'
  }catch{error.value='无法确认授权，请检查本机服务后重试'}
  finally{busy.value=undefined}
}
async function history(){
  message.value=error.value=''
  busy.value='history'
  try{
    const res=await fetch('/owner/downloads')
    if(!res.ok)throw new Error()
    records.value=(await res.json() as RecordRow[]).filter(r=>r.version_id===props.version)
    message.value=records.value.length?'':'最近 100 次传输中没有当前版本'
  }catch{error.value='无法读取记录，请检查登录状态后重试'}
  finally{busy.value=undefined}
}
</script>
<template>
  <details class="authorize">
    <summary>授权电脑下载<ChevronDown/></summary>
    <p>本机测试仅限自己的电脑。确认后可下载一次「{{name}}」。</p>
    <a href="/?pickup" target="_blank" rel="noopener">打开电脑下载页<ExternalLink/></a>
    <p>刷新二维码会撤销同一浏览器的上一次请求。</p>
    <form @submit.prevent="confirm">
      <label>扫描二维码图片<input type="file" accept="image/*" capture="environment" :disabled="!!busy" @change="scan"></label>
      <label>请求编号<input v-model.trim="id" placeholder="识别图片或粘贴编号" maxlength="32" :disabled="!!busy" @input="error=message=''"></label>
      <label>四位校验码<input class="pin" v-model.trim="code" inputmode="numeric" maxlength="4" autocomplete="off" :disabled="!!busy" @input="error=message=''"></label>
      <p v-if="error" role="alert">{{error}}</p>
      <p v-else-if="message||busy==='scan'" role="status">{{busy==='scan'?'正在识别二维码':message}}</p>
      <div class="buttons">
        <button class="primary" :disabled="!!busy||!/^[a-f0-9]{32}$/.test(id)||!/^\d{4}$/.test(code)">{{busy==='confirm'?'正在授权':'确认授权'}}</button>
        <button class="secondary" type="button" :disabled="!!busy" @click="history">{{busy==='history'?'正在读取':'查看最近传输'}}</button>
      </div>
    </form>
    <p v-for="r in records" :key="r.requested">{{new Date(r.requested).toLocaleString()}}　{{states[r.state]}}</p>
  </details>
</template>
<style scoped>
.authorize{border-block:1px solid var(--line);margin:10px 0;overflow-wrap:anywhere}
.authorize[open]{padding-bottom:16px}
summary,a,.buttons{display:flex;align-items:center;gap:8px}
summary{justify-content:space-between}
summary svg{transition:transform .18s}
.authorize[open] summary svg{transform:rotate(180deg)}
a{width:fit-content}
.pin{font:700 20px Consolas,monospace;letter-spacing:5px;color:#1747ce}
.buttons{flex-wrap:wrap;margin-top:16px}
.buttons button{margin:0}
[role=alert]{color:#b12727}
[role=status]{color:#1747ce}
@media(max-width:450px){.buttons button{width:100%}}
</style>
