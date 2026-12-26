<script setup lang="ts">
import {ref,computed} from 'vue'
import {ArrowLeft,RefreshCw,ReceiptText,ChevronDown} from 'lucide-vue-next'
import type {OrderRow} from '../../api/src/channel'

const props=defineProps<{rows:OrderRow[];busy:boolean;configured:boolean}>()
defineEmits<{back:[];refresh:[];sync:[order:string]}>()
const states={review:'待复核',support:'停发待售后',pending:'待支付',closing:'关单中',closed:'已关闭',paid:'已支付',refunding:'退款中',refunded:'已退款'}
const events={paid:'支付确认',closed:'订单关闭',refunding:'申请退款',refunded:'退款到账',refund_failed:'退款失败'}
const transfers={sending:'传输中',interrupted:'传输中断',finished:'传输完成'}
const query=ref(''),state=ref('')
const shown=computed(()=>{
  const term=query.value.trim().toLowerCase()
  return props.rows.filter(r=>(!state.value||state.value===r.state) &&
    [r.id,r.title].some(value=>value.toLowerCase().includes(term)))
})
const time=(s:string)=>new Date(s).toLocaleString('zh-CN',{hour12:false})
</script>
<template>
  <section>
    <button class="plain" :disabled="busy" @click="$emit('back')"><ArrowLeft/>返回资料</button>
    <div class="titlebar"><div><h1>订单管理</h1><p>{{configured?'通过微信查单核实付款和退款':'仅查看本机记录，未连接微信支付'}}</p></div>
      <button class="secondary" :disabled="busy" @click="$emit('refresh')"><RefreshCw/>刷新</button>
    </div>
    <div class="card">
      <div class="filters">
        <input v-model="query" type="search" aria-label="搜索订单" placeholder="订单号或商品名称">
        <select v-model="state" aria-label="订单状态"><option value="">全部状态</option>
          <option v-for="(name,key) in states" :key="key" :value="key">{{name}}</option>
        </select>
        <button class="plain" @click="query=state=''">清空筛选</button>
      </div>
      <TransitionGroup name="switch">
        <div v-if="!shown.length" key="empty" class="empty"><i class="mark"><ReceiptText/></i>
          <h2>{{rows.length?'没有匹配的订单':'暂无订单'}}</h2>
          <p>{{rows.length?'试试其他商品名或订单号':'小程序内的模拟购买不会写入工作台'}}</p>
        </div>
        <details v-for="r in shown" :key="r.id">
          <summary>
            <span><b>{{r.title}}</b><small>版本 {{r.version}} · {{r.id}}</small></span>
            <small>{{time(r.created)}}</small>
            <b>¥{{(r.price/100).toFixed(2)}}</b>
            <em :class="r.state">{{states[r.state]}}</em><ChevronDown/>
          </summary>
          <div class="info">
            <div><b>购买授权</b><p>{{r.readable?'允许下载':'不可下载'}} · {{r.license}}</p>
              <p>{{r.platform==='ios'?'iOS':'Android'}}</p>
              <p v-if="r.reason">{{r.reason}}</p></div>
            <div><b>支付与退款</b>
              <button class="secondary" v-if="configured" :disabled="busy" @click="$emit('sync',r.id)">{{r.deliveryPending?'查单并重试发货确认':'核对微信订单'}}</button><p v-if="!r.events.length">暂无记录</p>
              <p v-for="(e,i) in r.events" :key="i">{{events[e.kind]}} · {{time(e.at)}}</p></div>
            <div><b>原件下载</b><p v-if="!r.downloads.length">暂无记录</p>
              <p v-for="(d,i) in r.downloads" :key="i">{{transfers[d.state]}} · {{time(d.at)}}</p></div>
          </div>
        </details>
      </TransitionGroup>
    </div>
  </section>
</template>
<style scoped>
.titlebar{margin-top:12px}
.filters,summary,.info{display:grid;align-items:center;padding:20px 24px;gap:16px}
.filters{grid-template-columns:1fr 180px auto}
input,select{margin:0}
summary{grid-template-columns:minmax(0,1fr) 180px 100px 96px 18px;border-top:1px solid var(--line);color:inherit;overflow-wrap:anywhere}
summary small{display:block;margin-top:4px}
summary svg{transition:transform .18s}
details[open] svg{transform:rotate(180deg)}
em{text-align:center}
.paid{background:#edf2ff;color:var(--blue)}
.support,.review{background:#fff1f1;color:#b83232}
.info{background:#f7faff;grid-template-columns:repeat(3,1fr);align-items:start}
@media(max-width:760px){
  .filters,summary,.info{padding:16px;gap:10px}
  .filters{grid-template-columns:1fr auto}
  input,summary span{grid-column:1/-1}
  summary{grid-template-columns:1fr auto 18px}
  summary>small{grid-column:1/-1}
  .info{grid-template-columns:1fr}
}
@media(prefers-reduced-motion:reduce){summary svg{transition:none}}
</style>
