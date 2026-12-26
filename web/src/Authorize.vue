<script setup lang="ts">
import {ref} from 'vue'
import jsQR from 'jsqr'
const props=defineProps<{version:string;name:string}>()
const id=ref(''),code=ref(''),message=ref(''),busy=ref(false)
const states={sending:'传输中',finished:'传输已结束',interrupted:'传输中断'}
type RecordRow={requested:string;state:keyof typeof states;version_id:string}
const records=ref<RecordRow[]>([])
async function scan(event:Event){
  const input=event.target as HTMLInputElement
  const file=input.files?.[0]
  if(!file)return
  id.value=code.value=message.value=''
  busy.value=true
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
  }catch{message.value='识别失败，请裁剪二维码图片或粘贴请求编号'}
  finally{busy.value=false;input.value=''}
}
async function confirm(){
  busy.value=true
  try{
    const res=await fetch('/owner/downloads/'+id.value+'/confirm',{
      method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({version:props.version,code:code.value})
    })
    if(!res.ok){message.value=(await res.json()).message;return}
    id.value=code.value=''
    message.value='已授权，请在生成二维码的窗口下载'
  }catch{message.value='请检查本机服务'}
  finally{busy.value=false}
}
async function history(){
  try{
    const res=await fetch('/owner/downloads')
    if(!res.ok)throw new Error()
    records.value=(await res.json() as RecordRow[]).filter(r=>r.version_id===props.version)
    message.value=records.value.length?'':'最近 100 次传输中没有当前版本'
  }catch{message.value='无法读取记录，请检查登录状态'}
}
</script>
<template>
  <details class="authorize">
    <summary>授权电脑下载</summary>
    <p>仅向自己的电脑授权「{{name}}」。刷新二维码会撤销同一浏览器的前一次请求。</p>
    <a href="/?pickup" target="_blank" rel="noopener">打开电脑下载页</a>
    <label>扫描二维码图片<input type="file" accept="image/*" capture="environment" @change="scan"></label>
    <label>请求编号<input v-model.trim="id" placeholder="识别图片或粘贴编号" maxlength="32"></label>
    <label>四位校验码<input v-model.trim="code" inputmode="numeric" maxlength="4" autocomplete="off"></label>
    <button class="primary" :disabled="busy||!/^[a-f0-9]{32}$/.test(id)||!/^\d{4}$/.test(code)" @click="confirm">确认授权</button>
    <button class="secondary" @click="history">查看最近传输</button>
    <p role="status">{{message}}</p>
    <p v-for="r in records" :key="r.requested">{{new Date(r.requested).toLocaleString()}}　{{states[r.state]}}</p>
  </details>
</template>
<style scoped>.authorize{padding:0 14px;background:#f5f8ff;border-radius:12px;margin:10px 0}.authorize[open]{padding-bottom:12px}</style>
