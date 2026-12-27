<script setup lang="ts">
import {ref,computed} from 'vue'
import {ArrowLeft,RefreshCw,ReceiptText,ChevronDown,Search} from 'lucide-vue-next'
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
    <button class="plain back" :disabled="busy" @click="$emit('back')"><ArrowLeft/>返回资料</button>
    <div class="titlebar"><div><h1 tabindex="-1">订单管理</h1><p>{{configured?'通过微信查单核实付款和退款':'本机记录，未连接微信支付'}}</p></div>
      <button class="secondary" :disabled="busy" @click="$emit('refresh')"><RefreshCw/>刷新</button>
    </div>
    <div class="card" :aria-busy="busy">
      <div class="filters">
        <label class="search"><Search/><input v-model="query" type="search" aria-label="搜索订单" placeholder="订单号或商品名称"></label>
        <select v-model="state" aria-label="订单状态"><option value="">全部状态</option>
          <option v-for="(name,key) in states" :key="key" :value="key">{{name}}</option>
        </select>
        <button class="plain" @click="query=state=''">清空筛选</button>
      </div>
      <div v-if="shown.length" class="columns heading">
        <span>商品与订单号</span><span>下单时间</span><span>成交金额</span><span>订单状态</span>
      </div>
      <TransitionGroup name="switch">
        <div v-if="!shown.length" key="empty" class="empty"><i class="mark"><ReceiptText/></i>
          <h2>{{rows.length?'没有匹配的订单':'暂无订单'}}</h2>
          <p>{{rows.length?'试试其他商品名或订单号':configured?'有新订单后，请刷新查看':'小程序内的模拟购买不会写入工作台'}}</p>
        </div>
        <details v-for="r in shown" :key="r.id">
          <summary>
            <span><b>{{r.title}}</b> <small>版本 {{r.version}}</small><small>订单号 <code>{{r.id}}</code></small></span>
            <small><time :datetime="r.created">{{time(r.created)}}</time></small>
            <b class="amount">¥{{(r.price/100).toFixed(2)}}</b>
            <em :class="r.state">{{states[r.state]}}</em><ChevronDown/>
          </summary>
          <div class="info">
            <div><h2>购买授权</h2>
              <p><strong :class="{allowed:r.readable}">{{r.readable?'允许下载':'不可下载'}}</strong> · {{r.platform==='ios'?'iOS':'Android'}}</p>
              <p v-if="r.reason" class="warning">{{r.reason}}</p>
              <p>使用许可　{{r.license}}</p></div>
            <div><h2>支付与退款</h2>
              <button class="secondary" v-if="configured" :disabled="busy" @click="$emit('sync',r.id)">{{r.deliveryPending?'查单并重试发货确认':'核对微信订单'}}</button><p v-if="!r.events.length">暂无记录</p>
              <p v-for="(e,i) in r.events" :key="i">{{events[e.kind]}} · {{time(e.at)}}</p></div>
            <div><h2>原件下载</h2><p class="filename">{{r.filename}}</p><p v-if="!r.downloads.length">暂无记录</p>
              <p v-for="(d,i) in r.downloads" :key="i">{{transfers[d.state]}} · {{time(d.at)}}</p></div>
          </div>
        </details>
      </TransitionGroup>
    </div>
  </section>
</template>
<style scoped>
.filters,summary,.columns,.info{display:grid;align-items:center;padding:18px 24px;gap:16px}
.filters{grid-template-columns:minmax(0,1fr) 180px auto}
.search{width:100%;margin:0}
input,select{margin:0}
summary,.columns{grid-template-columns:minmax(0,1fr) 170px 100px 96px 18px;border-top:1px solid var(--line)}
.columns{padding-block:12px}
.columns span:last-child,em{text-align:center}
summary{color:inherit;overflow-wrap:anywhere}
summary b,.info h2{font-size:15px}
summary b+small{margin-left:5px}
summary span small:last-child{display:block;margin-top:4px}
summary code{user-select:all;font-family:Consolas,monospace}
summary svg{color:var(--muted);transition:transform .18s}
details[open] summary{background:#f7faff}
@media(hover:hover){summary:hover{background:#f7faff}}
details[open] svg{transform:rotate(180deg)}
.paid{background:#edf2ff;color:var(--blue)}
.support,.review{background:#fff1f1;color:#b12727}
.info{background:#f7faff;grid-template-columns:repeat(3,minmax(0,1fr));align-items:start;padding-top:0;overflow-wrap:anywhere}
.info>div{border-top:1px solid var(--line);padding-top:16px}
.info button{margin-top:10px}
.info .filename,.info strong{color:#141e34}
.info .allowed{color:#1747ce}
.info .warning{color:#b12727}
@media(max-width:760px){
  .filters,summary,.info{padding:16px;gap:10px}
  .filters{grid-template-columns:minmax(0,1fr) auto}
  .columns{display:none}
  .search,summary span,summary>small{grid-column:1/-1}
  summary{grid-template-columns:minmax(0,1fr) auto 18px}
  .info{grid-template-columns:1fr;padding-top:0}
}
@media(prefers-reduced-motion:reduce){summary svg{transition:none}}
</style>
