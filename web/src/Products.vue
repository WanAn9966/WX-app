<script setup lang="ts">
import {computed,onMounted,ref} from 'vue'
import {ArrowLeft,ArrowRight,BookOpen,Check,ChevronRight,CloudUpload,FileArchive,FileText,Layers,LogOut,Monitor,Plus,Search,ShieldCheck,X} from 'lucide-vue-next'
import Orders from './Orders.vue'
import type {OrderRow} from '../../api/src/channel'
import Authorize from './Authorize.vue'
import type {OwnerVersion,Version} from '../../api/src/catalog'

const labels = {draft:'草稿',preview:'展示中',offline:'已下架',blocked:'已停发'}
const kinds = {project:'项目源码',interview:'面试题库',other:'其他资料'}
const fields = [
  ['audience','适用人群','例如 准备后端面试的同学'],
  ['description','内容说明','介绍资料解决的问题'],
  ['contents','交付清单','列出文件与配套说明'],
  ['environment','使用环境','例如 PDF 阅读器或 JDK 17'],
  ['license','使用许可','说明允许的使用范围'],
  ['contact','售后联系方式','填写可公开的售后联系渠道']
] as const
const fresh = ():Version['meta']=>({
  title:'',kind:'project',priceFen:0,tags:[],version:'1.0',audience:'',description:'',
  contents:'',environment:'',license:'',contact:'',preview:'',approved:false
})
const screen=ref<'orders'|'login'|'list'|'editor'>('login')
const password=ref(''), busy=ref(false), error=ref(''), note=ref('')
type Config={external:boolean;configured:boolean;sales:boolean;approvals?:{versionId:string;kind:string;priceFen:number;platforms:string[]}[]}
const config=ref<Config>()
function isApproved(row:Version){
  return config.value?.approvals?.some(r=>r.versionId===row.id&&r.kind===row.meta.kind&&r.priceFen===row.meta.priceFen)
}
function stateName(row:Version){
  return row.published&&isApproved(row)?'小程序已展示':labels[row.state]
}
async function syncOrder(order:string){
  try{await request('/owner/orders/'+order+'/sync',{})}
  finally{if(screen.value==='orders')await showOrders()}
  note.value='已完成本次查询，请以订单状态为准'
}
const orders=ref<OrderRow[]>([])
async function showOrders(){
  orders.value=await request('/owner/orders')
  screen.value='orders'
}
const rows=ref<OwnerVersion[]>([]), id=ref(''), parent=ref('')
const query=ref(''), filter=ref('all')
const meta=ref(fresh()), amount=ref(''), tags=ref(''), reason=ref('')
const selected=ref<File>(), fileInput=ref<HTMLInputElement>(), invalidFile=ref(false)
const current=computed(()=>rows.value.find(item=>item.id===id.value))
const locked=computed(()=>!!current.value && current.value.state!=='draft')
const shown=computed(()=>rows.value.filter(row=> (filter.value==='all'||row.state===filter.value)
  && [row.meta.title,...row.meta.tags].some(t=>t.toLowerCase().includes(query.value.toLowerCase().trim()))))
const price=(fen:number)=>(fen/100).toFixed(2)
const size=(n:number)=>n<1000000?Math.ceil(n/1000)+' KB':(n/1000000).toFixed(1)+' MB'
const replacementMissing=computed(()=>invalidFile.value||!!current.value?.pending&&!selected.value)
const steps=computed(()=>[!!meta.value.title.trim(),!replacementMissing.value&&!!(selected.value||current.value?.file),!!meta.value.preview.trim(),meta.value.approved])
const chosenName=computed(()=>selected.value?.name ?? current.value?.file?.filename)

function discardStaleEdit(){
  selected.value=undefined
  screen.value='list'
}
async function request(url:string,body?:object){
  const options:RequestInit=body instanceof File?
    {method:'PUT',headers:{'content-type':'application/octet-stream'},body}:
    body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{}
  const res=await fetch(url,options)
  const data=await res.json()
  if(!res.ok){
    if(res.status===403 && url!=='/login') {screen.value='login'; rows.value=[]; orders.value=[]; selected.value=undefined}
    if(res.status===409&&url.endsWith('/edit')){
      discardStaleEdit()
      await refresh()
    }
    throw new Error(data.message)
  }
  return data
}
async function run(task:()=>Promise<void>){
  if(busy.value)return
  busy.value=true
  error.value=note.value=''
  try {await task()} catch(e){error.value=e instanceof Error?e.message:'操作失败，请检查本机服务'}
  finally{busy.value=false}
}
async function refresh(){ rows.value=await request('/owner/items') }
async function login(){
  await request('/login',{password:password.value})
  password.value=''
  config.value=await request('/owner/release')
  await refresh()
  screen.value='list'
}
async function logout(){
  await request('/logout',{})
  rows.value=[]
  orders.value=[]
  selected.value=undefined
  screen.value='login'
}
onMounted(async()=>{
  const res=await fetch('/owner/items')
  if(res.ok){rows.value=await res.json();await run(async()=>{config.value=await request('/owner/release');screen.value='list'})}
  else if(res.status!==403)error.value='无法打开商品列表，请检查本机服务'
})
function back(){
  if(busy.value)return
  screen.value='list'
  selected.value=undefined
  error.value=note.value=''
}
function edit(row?:Version,upgrade=false){
  error.value=note.value=reason.value=''
  invalidFile.value=false
  selected.value=undefined
  if(fileInput.value)fileInput.value.value=''
  id.value=row&&!upgrade?row.id:''
  parent.value=row&&upgrade?row.id:''
  meta.value=row?{...row.meta}:fresh()
  if(upgrade){meta.value.version='';meta.value.approved=false}
  amount.value=row?price(row.meta.priceFen):''
  tags.value=meta.value.tags.join('，')
  screen.value='editor'
  window.scrollTo(0,0)
}
function choose(event:Event){
  const input=event.target as HTMLInputElement
  selected.value=undefined
  error.value=note.value=''
  const file=input.files?.[0]
  if(!file)return
  if(!/\.(zip|pdf)$/i.test(file.name)||!file.size||file.size>200000000){
    invalidFile.value=true
    error.value='请选择非空且不超过 200 MB 的 ZIP 或 PDF'
    input.value=''
    return
  }
  invalidFile.value=false
  selected.value=file
}
const validPrice=computed(()=>/^\d{1,6}(\.\d{1,2})?$/.test(amount.value)&&Number(amount.value)>0)
const priceChanged=computed(()=>!validPrice.value||fen()!==current.value?.meta.priceFen)
function fen(){
  if(!validPrice.value)
    throw new Error('请输入正数价格，最多两位小数')
  return Math.round(Number(amount.value)*100)
}
async function upload(op:'file'|'restore',revision:string){
  const file=selected.value
  if(!file)throw new Error('请先选择文件')
  note.value='正在上传并校验原件，请勿关闭页面'
  try{
    const saved=await request('/owner/'+id.value+'/'+op+'?name='+encodeURIComponent(file.name)+'&revision='+encodeURIComponent(revision),file)
    selected.value=undefined
    if(fileInput.value)fileInput.value.value=''
    return saved.revision
  }catch(error){
    // A failed transfer may have outlived another editor's successful save.
    if(screen.value==='editor'){
      discardStaleEdit()
      await refresh()
    }
    throw error
  }finally{note.value=''}
}
async function save(preview:boolean){
  if(preview&&replacementMissing.value)throw new Error('请先选择有效的原件')
  if(!meta.value.title.trim())throw new Error('请填写商品标题')
  meta.value.priceFen=fen()
  meta.value.tags=tags.value.split(/[,，]/).map(t=>t.trim()).filter(Boolean)
  let revision:string
  if(!id.value){
    const created=await request('/owner/drafts',{...meta.value,parentId:parent.value})
    id.value=created.id
    revision=created.revision
  }else{
    if(!current.value)throw new Error('请刷新页面后重新打开草稿')
    const saved=await request('/owner/'+id.value+'/edit',{...meta.value,replacing:invalidFile.value||!!selected.value,revision:current.value.revision})
    revision=saved.revision
  }
  if(selected.value)revision=await upload('file',revision)
  await refresh()
  if(revision!==current.value?.revision){
    discardStaleEdit()
    throw new Error('草稿已更新，请重新打开后核对')
  }
  if(preview)await action('preview')
  else note.value='草稿已保存在本机'
}
async function action(type:string){
  if(!current.value)throw new Error('请刷新页面后重新打开商品')
  const revision=current.value.revision
  if(type==='restore') {
    await upload('restore',revision)
  } else {
    if(type==='publish'&&(priceChanged.value||!window.confirm('确认以 ¥'+price(fen())+' 展示该版本、样例和售后联系方式？购买仍受渠道配置限制。')))return
    if(type==='review'&&!window.confirm('已重新核实内容和授权，确认解除停发？解除后仍为下架状态。'))return
    if(type==='preview'&&!window.confirm('确认加入本机展示？同一商品的旧版将自动下架。'))return
    const body=type==='price'?{priceFen:fen()}:type==='review'?{approved:true}:{reason:reason.value}
    await request('/owner/'+id.value+'/'+type,{...body,revision})
  }
  await refresh()
  if(current.value)edit(current.value)
  note.value='已更新本机记录'
}
</script>

<template>
  <header><div class="wrap head"><div class="brand"><i><Layers/></i>知栈</div><span class="divider"></span>店主工作台
    <span class="local"><Monitor/>{{config?.external?'店主管理':'仅本机'}}</span>
    <button v-if="screen!=='login'" class="plain" :disabled="busy" @click="run(logout)"><LogOut/>退出</button>
  </div></header>
  <main class="wrap">
    <Transition name="switch" mode="out-in">
      <form v-if="screen==='login'" class="login card" @submit.prevent="run(login)">
        <i class="mark"><Layers/></i>
        <h1>登录知栈</h1><p>输入启动服务时终端显示的本机口令</p>
        <label>店主口令<input type="password" required v-model="password" placeholder="本次启动的登录口令" autocomplete="current-password"></label>
        <button class="primary" :disabled="busy">进入工作台<ArrowRight/></button>
        <small><ShieldCheck/>文件与数据保存在这台电脑</small>
      </form>
      <Orders :configured="config?.configured===true" @sync="order=>run(()=>syncOrder(order))" v-else-if="screen==='orders'" key="orders" :rows="orders" :busy="busy" @back="back" @refresh="run(showOrders)"/>
      <section v-else-if="screen==='list'" key="list">
        <div class="titlebar"><div><h1>资料管理</h1><p>{{config?.external?'本机预览后，可单独发布已核准的版本。':'管理原件和版本，展示仅在本机生效。'}}</p></div>
          <div class="line"><button class="secondary" :disabled="busy" @click="run(showOrders)">订单管理</button>
            <button class="primary" :disabled="busy" @click="edit()"><Plus/>新建商品</button></div>
        </div>
        <div class="card catalog">
          <div class="tools"><nav><button class="plain" :class="{active:filter==='all'}" @click="filter='all'">全部 {{rows.length}}</button>
            <button v-for="(name,key) in labels" :key="key" class="plain" :class="{active:filter===key}" @click="filter=key">{{name}}</button>
          </nav><label class="search"><Search/><input aria-label="搜索" placeholder="搜索标题或技术标签" v-model="query"></label></div>
          <div v-if="!shown.length" class="empty"><i class="mark"><BookOpen/></i>
            <h2>{{rows.length?'没有符合条件的版本':'上架你的第一份资料'}}</h2>
            <p>{{rows.length?'更换关键词或查看全部状态':'准备一个 ZIP 或 PDF，再写一段给买家看的样例。'}}</p>
            <button v-if="rows.length" @click="query='';filter='all'">清除筛选</button>
            <button v-else class="secondary" :disabled="busy" @click="edit()"><Plus/>创建草稿</button>
          </div>
          <template v-else>
            <div class="data heading"><span>商品与原件</span><span>分类</span><span>版本</span><span>售价</span><span>状态</span></div>
            <TransitionGroup name="switch">
              <button class="data record" v-for="row in shown" :key="row.id" :disabled="busy" @click="edit(row)">
                <span class="product"><i :class="{pdf:row.file?.filename.toLowerCase().endsWith('.pdf')}"><FileText v-if="row.file?.filename.toLowerCase().endsWith('.pdf')"/><FileArchive v-else/></i>
                  <span><b>{{row.meta.title}}</b><small>{{row.file?row.file.filename+'　'+size(row.file.bytes):'待上传原件'}}</small></span>
                </span>
                <span class="kind">{{kinds[row.meta.kind]}}</span>
                <span>{{row.meta.version?'v'+row.meta.version:'未填版本'}}</span>
                <b>¥{{price(row.meta.priceFen)}}</b>
                <span><em :class="row.state">{{stateName(row)}}</em></span><ChevronRight/>
              </button>
            </TransitionGroup>
          </template>
        </div>
      </section>
      <section v-else key="editor">
        <button class="plain back" :disabled="busy" @click="back"><ArrowLeft/>资料管理</button>
        <div class="titlebar"><h1>{{locked?'版本详情':parent?'新建版本':id?'编辑草稿':'新建商品'}}</h1>
          <em v-if="current" :class="current.state">{{stateName(current)}}</em>
        </div>
        <fieldset :disabled="busy" class="layout">
          <div class="card form">
            <h2>商品信息</h2>
            <label>商品标题<input v-model="meta.title" :readonly="locked" maxlength="70" placeholder="例如 Java 高频面试题集"></label>
            <div class="pair">
              <label>分类<select v-model="meta.kind" :disabled="locked"><option v-for="(name,key) in kinds" :key="key" :value="key">{{name}}</option></select></label>
              <label>版本号<input v-model="meta.version" :readonly="locked" maxlength="30" placeholder="例如 2.0"></label>
            </div>
            <div class="pair"><label>售价（元）<input v-model="amount" inputmode="decimal" placeholder="0.00"></label>
              <label v-if="!locked">技术标签（选填）<input v-model="tags" placeholder="用逗号分隔"></label>
              <button v-else class="secondary" @click="run(()=>action('price'))">保存新售价</button>
            </div>
            <h2>交付原件</h2>
            <label v-if="!locked" class="upload">
              <CloudUpload/><b>{{chosenName || '选择 ZIP 或 PDF 文件'}}</b>
              <small>单个文件不超过 200 MB，保存时上传至本机</small>
              <input type="file" aria-label="选择原件" ref="fileInput" accept=".pdf,.zip" @change="choose">
            </label>
            <p v-if="current?.pending" role="alert">替换原件尚未完成，请重新选择文件后保存。原文件不会随新说明展示。</p>
            <div v-if="current?.file" class="details">
              <b>{{current.file.filename}}</b>　{{size(current.file.bytes)}}
              <small>SHA-256　{{current.file.sha256}}</small>
              <a v-if="current.state!=='blocked'" :href="'/owner/'+id+'/file'" download>下载已保存的原件</a>
              <Authorize v-if="locked && current.state!=='blocked'" :key="id" :version="id" :name="current.file.filename"/>
              <details v-if="locked"><summary>恢复相同内容的备份</summary>
                <input type="file" aria-label="选择备份" ref="fileInput" accept=".pdf,.zip" @change="choose">
                <button class="secondary" :disabled="!selected" @click="run(()=>action('restore'))">核对并恢复</button>
              </details>
            </div>
            <h2>公开介绍</h2>
            <label>文字样例<textarea v-model="meta.preview" :readonly="locked" maxlength="4000" placeholder="只填写允许公开的节选，不要粘贴原件地址"></textarea></label>
            <label v-for="[key,label,hint] in fields" :key="key">{{label}}<input v-model="meta[key]" :readonly="locked" :placeholder="hint" maxlength="4000"></label>
            <label class="check"><input type="checkbox" v-model="meta.approved" :disabled="locked">我已确认有权销售，文件不含密钥和个人隐私</label>
          </div>
          <aside>
            <div class="card previewCard">
              <div class="line"><b>买家视图预览</b><Monitor/></div>
              <div class="cover"><Layers/><span>{{kinds[meta.kind]}}</span></div>
              <h2>{{meta.title || '未命名商品'}}</h2>
              <strong>{{amount?'¥'+amount:'待定价'}}</strong>
              <p>{{meta.audience}}</p>
              <div class="excerpt">{{meta.preview || '填写样例后在这里预览'}}</div>
              <details><summary>查看交付与使用说明</summary>
                <p>{{chosenName}}　{{meta.version}}</p>
                <p v-for="[key,label] in fields" :key="key">{{label}}　{{meta[key]}}</p>
              </details>
            </div>
            <div class="card actions">
              <template v-if="!locked">
                <div class="line"><b>上架准备</b><small>仅本机展示</small></div>
                <span v-for="(title,i) in ['商品标题','交付原件','文字样例','授权确认']" :key="title" :class="{checked:steps[i]}"><Check/>{{title}}</span>
                <button class="primary" :disabled="replacementMissing" @click="run(()=>save(true))">保存并在本机展示</button>
                <button class="secondary" @click="run(()=>save(false))">保存草稿</button>
              </template>
              <template v-else-if="current">
                <details class="release-ids"><summary>商品与版本编号</summary>
                  <p>商品 ID　{{current.product}}</p><p>版本 ID　{{current.id}}</p>
                  <p>分类　{{current.meta.kind}} · 定价 {{current.meta.priceFen}} 分</p>
                </details>
                <template v-if="config?.external && current.state==='preview'">
                  <p v-if="!isApproved(current)">此版本或价格未登记，暂不对外展示</p>
                  <template v-else>
                    <p>{{config.sales?'购买范围取决于终端和道具配置':'新订单已关闭，仅供浏览'}}</p>
                    <p v-if="priceChanged">{{current.published?'保存新售价后将暂停展示，需重新核对并发布':'请先保存新售价，再核对发布信息'}}</p>
                    <button v-if="!current.published" :disabled="priceChanged" class="primary" @click="run(()=>action('publish'))">发布到小程序</button>
                  </template>
                </template>
                <button class="primary" @click="edit(current,true)"><Plus/>发布新版本草稿</button>
                <button class="secondary" v-if="current.state==='preview'" @click="run(()=>action('offline'))">普通下架</button>
                <p v-if="current.state==='offline'">{{current.reason}}</p>
                <button class="secondary" v-if="current.state==='offline'" @click="run(()=>action('preview'))">恢复本机展示</button>
                <template v-if="current.state!=='blocked'">
                  <label>紧急停发原因（买家可见）<input v-model="reason" placeholder="例如发现敏感信息"></label>
                  <button class="danger" :disabled="!reason.trim()" @click="run(()=>action('block'))">停发此版本</button>
                </template>
                <template v-else><p>停发原因　{{current.reason}}</p><button class="secondary" @click="run(()=>action('review'))">复核后解除停发</button></template>
              </template>
            </div>
          </aside>
        </fieldset>
      </section>
    </Transition>
    <Transition name="switch"><div v-if="error || note" class="notice" :class="{error}" role="status">{{error || note}}<button class="plain" @click="error='';note=''"><X/></button></div></Transition>
  </main>
</template>
