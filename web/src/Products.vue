<script setup lang="ts">
import {computed,nextTick,onMounted,ref,watchEffect} from 'vue'
import {ArrowLeft,ArrowRight,Check,Circle,CodeXml,Eye,EyeOff,ChevronRight,CloudUpload,FileArchive,FileText,Layers,LogOut,Monitor,Plus,Search,ShieldCheck,SquarePen,PackageOpen,X} from 'lucide-vue-next'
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
const previewFields=fields.filter(([key])=>key!=='license'&&key!=='environment')
const fresh = ():Version['meta']=>({
  title:'',kind:'project',priceFen:0,tags:[],version:'1.0',audience:'',description:'',
  contents:'',environment:'',license:'',contact:'',preview:'',approved:false
})
const passwordField=ref<HTMLInputElement>(), reveal=ref(false)
let previousControl:HTMLElement|null=null
function dismiss(){
  error.value=note.value=''
  if(screen.value==='login')passwordField.value?.focus()
  else if(previousControl?.isConnected&&!previousControl.matches(':disabled'))previousControl.focus()
  else document.querySelector<HTMLElement>('main h1')?.focus()
}
function focusScreen(el:Element){
  if(document.activeElement!==document.body)return
  el.querySelector<HTMLElement>('h1')?.focus()
}
const screen=ref<'loading'|'orders'|'login'|'list'|'editor'>('loading')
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
let draftRevision:string|undefined
let creating:(Version['meta'] & {parentId:string;draftId:string;replacing:boolean})|undefined
const uploadWarning=ref('')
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
const steps=computed(()=>[
  {label:'标题与版本',done:!!meta.value.title.trim()&&!!meta.value.version.trim()},
  {label:'有效售价',done:validPrice.value},
  {label:uploadWarning.value?'原件待重传':'交付原件',done:!uploadWarning.value&&!replacementMissing.value&&!!(selected.value||current.value?.file)},
  {label:'文字样例',done:!!meta.value.preview.trim()},
  {label:'公开说明',done:fields.every(([key])=>meta.value[key].trim())},
  {label:'授权确认',done:meta.value.approved}
])
const complete=computed(()=>steps.value.every(step=>step.done))
const chosenName=computed(()=>!locked.value&&selected.value?selected.value.name:current.value?.file?.filename)
const savedValues=ref('')
const values=computed(()=>JSON.stringify([meta.value,amount.value,tags.value,reason.value]))
const dirty=computed(()=>screen.value==='editor'&&(!!selected.value||values.value!==savedValues.value))
function canLeave(){
  return !dirty.value||window.confirm('有未保存的更改。离开会丢失这些更改和已选文件，确认离开？')
}
watchEffect(cleanup=>{
  if(!dirty.value)return
  const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=true}
  window.addEventListener('beforeunload',warn)
  cleanup(()=>window.removeEventListener('beforeunload',warn))
})

function discardStaleEdit(){
  selected.value=undefined
  screen.value='list'
}
async function readResponse(url:string,options?:RequestInit){
  try{
    const res=await fetch(url,options)
    return {res,data:await res.json()}
  }catch{
    throw new Error(options?.method?'未能确认操作结果，请检查网络并核对记录后再提交':'无法获取最新记录，请检查网络后重新核对')
  }
}
async function request(url:string,body?:object){
  const options:RequestInit=body instanceof File?
    {method:'PUT',headers:{'content-type':'application/octet-stream'},body}:
    body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{}
  const {res,data}=await readResponse(url,options)
  if(!res.ok){
    if(res.status===403 && url!=='/login') {screen.value='login'; rows.value=[]; orders.value=[]; selected.value=undefined}
    if(url==='/owner/drafts'&&res.status<500)creating=undefined
    if(res.status===409&&(url.endsWith('/edit')||url==='/owner/drafts')){
      discardStaleEdit()
      await refresh()
    }
    throw new Error(data.message)
  }
  return data
}
async function run(task:()=>Promise<void>){
  if(busy.value)return
  previousControl=document.activeElement instanceof HTMLElement?document.activeElement:null
  busy.value=true
  error.value=note.value=''
  try {await task()} catch(e){error.value=e instanceof Error?e.message:'操作失败，请检查本机服务'}
  finally{busy.value=false}
}
async function refresh(){ rows.value=await request('/owner/items') }
async function login(){
  reveal.value=false
  await request('/login',{password:password.value})
  password.value=''
  config.value=await request('/owner/release')
  await refresh()
  screen.value='list'
}
async function logout(){
  if(!canLeave())return
  await request('/logout',{})
  rows.value=[]
  orders.value=[]
  selected.value=undefined
  screen.value='login'
}
onMounted(()=>run(async()=>{
  try{
    const {res,data}=await readResponse('/owner/items')
    if(res.ok){rows.value=data;config.value=await request('/owner/release');screen.value='list'}
    else if(res.status!==403)error.value='无法打开商品列表，请检查本机服务'
  }finally{
    if(screen.value==='loading')screen.value='login'
  }
}))
function back(){
  if(busy.value||!canLeave())return
  screen.value='list'
  selected.value=undefined
  error.value=note.value=''
}
function edit(row?:Version,upgrade=false){
  if(upgrade&&!canLeave())return
  issue.value=undefined
  error.value=note.value=reason.value=''
  invalidFile.value=false
  selected.value=undefined
  if(fileInput.value)fileInput.value.value=''
  id.value=row&&!upgrade?row.id:''
  creating=undefined
  draftRevision=current.value?.revision
  uploadWarning.value=''
  parent.value=row&&upgrade?row.id:''
  meta.value=row?{...row.meta}:fresh()
  if(upgrade){meta.value.version='';meta.value.approved=false}
  amount.value=row?price(row.meta.priceFen):''
  tags.value=meta.value.tags.join('，')
  savedValues.value=values.value
  screen.value='editor'
  window.scrollTo(0,0)
}
function choose(event:Event){
  const input=event.target as HTMLInputElement
  uploadWarning.value=''
  selected.value=undefined
  error.value=note.value=''
  previousControl=input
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
const issue=ref<{field:string;message:string}>()
function validation(field:string){
  if(issue.value?.field===field)return {'aria-invalid':true,'aria-describedby':'field-error',onInput:()=>{issue.value=undefined}}
}
function firstIssue(preview:boolean){
  if(!meta.value.title.trim())return {field:'title',message:'请填写商品标题'}
  if(preview&&!meta.value.version.trim())return {field:'version',message:'请填写版本号'}
  if(!validPrice.value)return {field:'price',message:'售价需大于 0，整数最多六位，最多两位小数'}
  if(!preview)return
  if(replacementMissing.value||!selected.value&&!current.value?.file)return {field:'file',message:'请选择 ZIP 或 PDF 原件'}
  if(!meta.value.preview.trim())return {field:'preview',message:'请填写可公开的文字样例'}
  for(const [field,label] of fields)if(!meta.value[field].trim())return {field,message:'请填写'+label}
  if(!meta.value.approved)return {field:'approved',message:'请核实销售授权和文件内容后勾选确认'}
}
async function submit(preview=false){
  issue.value=firstIssue(preview)
  if(!issue.value)return run(()=>locked.value?action('price'):save(preview))
  error.value=note.value=''
  await nextTick()
  const input=document.querySelector<HTMLElement>('[aria-describedby="field-error"]')!
  input.focus({preventScroll:true})
  input.scrollIntoView({block:'center'})
}
const priceChanged=computed(()=>!validPrice.value||fen()!==current.value?.meta.priceFen)
function fen(){
  if(!validPrice.value)
    throw new Error('请输入正数价格，最多两位小数')
  return Math.round(Number(amount.value)*100)
}
async function upload(op:'file'|'restore',revision:string){
  const file=selected.value
  if(!file)throw new Error('请先选择文件')
  uploadWarning.value=''
  note.value='正在上传并校验原件，请勿关闭页面'
  try{
    const saved=await request('/owner/'+id.value+'/'+op+'?name='+encodeURIComponent(file.name)+'&revision='+encodeURIComponent(revision),file)
    selected.value=undefined
    if(fileInput.value)fileInput.value.value=''
    return saved.revision
  }catch(error){
    if(screen.value!=='editor')throw error
    if(op==='restore'){
      discardStaleEdit()
      await refresh()
      throw error
    }
    // Keep the local file while offline. The next save must use the last acknowledged revision.
    uploadWarning.value='草稿信息已保存。已保留所选文件，请在网络恢复后重新保存。'
    try{await refresh()}
    catch(refreshError){
      if(screen.value!=='editor')throw refreshError
      throw new Error('所选文件已保留，请重新保存')
    }
    if(current.value?.revision!==revision){
      discardStaleEdit()
      throw new Error('服务器上的草稿已更新，请重新打开并核对原件后再操作')
    }
    if(error instanceof Error)uploadWarning.value='草稿信息已保存。已保留所选文件。'+error.message
    throw new Error('所选文件已保留，请核对后重新保存')
  }finally{note.value=''}
}
async function save(preview:boolean){
  meta.value.priceFen=fen()
  meta.value.tags=tags.value.split(/[,，]/).map(t=>t.trim()).filter(Boolean)
  const replacing=invalidFile.value||!!selected.value
  const needsEdit=!!id.value||!!creating
  if(!id.value){
    // Resend the same creation intent, then apply edits made while waiting for recovery.
    if(!creating)creating={...meta.value,parentId:parent.value,draftId:crypto.randomUUID(),replacing}
    const created=await request('/owner/drafts',creating)
    id.value=created.id
    draftRevision=created.revision
    creating=undefined
  }else if(!draftRevision){
    throw new Error('请刷新页面后重新打开草稿')
  }
  if(needsEdit){
    const saved=await request('/owner/'+id.value+'/edit',{...meta.value,replacing,revision:draftRevision})
    draftRevision=saved.revision
  }
  if(!draftRevision)throw new Error('未取得草稿修订号，请刷新后核对')
  if(selected.value)draftRevision=await upload('file',draftRevision)
  await refresh()
  if(draftRevision!==current.value?.revision){
    discardStaleEdit()
    throw new Error('草稿已更新，请重新打开后核对')
  }
  savedValues.value=values.value
  if(preview)await action('preview')
  else note.value='草稿已保存在本机工作台，尚未发布'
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
  <header><div class="wrap head"><div class="brand"><i><Layers/></i>程序员藏宝阁</div><span class="divider"></span><span class="head-context">店主工作台</span>
    <span class="local"><ShieldCheck aria-hidden="true"/>{{config?.external?'店主管理':'私有访问'}}</span>
    <button v-if="screen!=='login'&&screen!=='loading'" class="plain" :disabled="busy" @click="run(logout)"><LogOut/>退出</button>
  </div></header>
  <main class="wrap">
    <Transition name="switch" mode="out-in" @after-enter="focusScreen">
      <p v-if="screen==='loading'" class="empty" role="status">正在打开工作台</p>
      <form v-else-if="screen==='login'" class="login card" @submit.prevent="run(login)">
        <div class="folder" aria-hidden="true"><span><FileText/></span><span><CodeXml/></span><i><Layers/></i></div>
        <h1 tabindex="-1">店主登录</h1>
        <p>在此浏览器登录后，可保持登录 30 天。</p>
        <label for="owner-password">店主口令</label>
        <div class="secret">
          <input id="owner-password" ref="passwordField" :type="reveal?'text':'password'" required v-model="password" autocomplete="current-password">
          <button type="button" class="plain" :aria-label="reveal?'隐藏口令':'显示口令'" @click="reveal=!reveal"><EyeOff v-if="reveal"/><Eye v-else/></button>
        </div>
        <button class="primary" :disabled="busy">{{busy?'正在登录':'进入工作台'}}<ArrowRight/></button>
        <small><ShieldCheck/>仅限店主使用，请勿分享口令</small>
      </form>
      <Orders :configured="config?.configured===true" @sync="order=>run(()=>syncOrder(order))" v-else-if="screen==='orders'" key="orders" :rows="orders" :busy="busy" @back="back" @refresh="run(showOrders)"/>
      <section v-else-if="screen==='list'" key="list" class="listing">
        <div class="titlebar"><div><h1 tabindex="-1">资料管理</h1><p>{{config?.external?'本机预览后，可单独发布已核准的版本。':'当前仅供店主预览，资料不会同步到小程序。'}}</p></div>
          <div class="line"><button class="secondary" :disabled="busy" @click="run(showOrders)">订单管理</button>
            <button class="primary" :disabled="busy" @click="edit()"><Plus/>新建商品</button></div>
        </div>
        <div class="card catalog">
          <div class="tools"><nav aria-label="按版本状态筛选"><button class="plain" :aria-pressed="filter==='all'" :class="{active:filter==='all'}" @click="filter='all'">全部 {{rows.length}}</button>
            <button v-for="(name,key) in labels" :key="key" class="plain" :aria-pressed="filter===key" :class="{active:filter===key}" @click="filter=key">{{name}}</button>
          </nav><label class="search"><Search/><input aria-label="搜索" placeholder="搜索标题或技术标签" v-model="query"></label></div>
          <div v-if="!shown.length" class="empty"><i v-if="rows.length" class="mark"><Search/></i>
            <div v-else class="folder" aria-hidden="true"><span><FileText/></span><span><CodeXml/></span><i><Layers/></i></div>
            <h2>{{rows.length?'没有符合条件的版本':'添加第一份资料'}}</h2>
            <p>{{rows.length?'更换关键词或查看全部状态':'上传 ZIP 或 PDF，填写环境、许可和文字样例。'}}</p>
            <button v-if="rows.length" @click="query='';filter='all'">清除筛选</button>
            <button v-else class="secondary" :disabled="busy" @click="edit()"><Plus/>创建草稿</button>
          </div>
          <template v-else>
            <div class="data heading"><span>商品与原件</span><span>环境与许可</span><span>版本</span><span>售价</span><span>状态</span></div>
            <TransitionGroup name="switch">
              <button class="data record" v-for="row in shown" :key="row.id" :disabled="busy" @click="edit(row)">
                <span class="product"><i :class="{pdf:row.file?.filename.toLowerCase().endsWith('.pdf')}"><FileText v-if="row.file?.filename.toLowerCase().endsWith('.pdf')"/><FileArchive v-else/></i>
                  <span><b>{{row.meta.title}}</b><small>{{kinds[row.meta.kind]}} · {{row.file?row.file.filename+' · '+size(row.file.bytes):'待上传原件'}}</small></span>
                </span>
                <span class="requirements"><span>{{row.meta.environment || '未填环境'}}</span><small>{{row.meta.license || '未填许可'}}</small></span>
                <span>{{row.meta.version?'v'+row.meta.version:'未填版本'}}</span>
                <b class="amount">¥{{price(row.meta.priceFen)}}</b>
                <span><em :class="row.state">{{stateName(row)}}</em></span><ChevronRight/>
              </button>
            </TransitionGroup>
          </template>
        </div>
      </section>
      <section v-else key="editor">
        <button class="plain back" :disabled="busy" @click="back"><ArrowLeft/>资料管理</button>
        <div class="titlebar"><h1 tabindex="-1">{{locked?'版本详情':parent?'新建版本':id?'编辑草稿':'新建商品'}}</h1>
          <em v-if="current" :class="current.state">{{stateName(current)}}</em>
        </div>
        <fieldset :disabled="busy" class="layout">
          <div class="card form">
            <h2><SquarePen/>商品信息</h2>
            <label>商品标题<input v-model="meta.title" v-bind="validation('title')" :readonly="locked" maxlength="70" placeholder="例如 Java 高频面试题集"></label>
            <p v-if="issue?.field==='title'" id="field-error">{{issue.message}}</p>
            <div class="pair">
              <label>分类<select v-model="meta.kind" :disabled="locked"><option v-for="(name,key) in kinds" :key="key" :value="key">{{name}}</option></select></label>
              <label>版本号<input v-model="meta.version" v-bind="validation('version')" :readonly="locked" maxlength="30" placeholder="例如 2.0"></label>
              <p v-if="issue?.field==='version'" id="field-error" class="version-error">{{issue.message}}</p>
            </div>
            <div class="pair"><label>售价（元）<input v-model="amount" v-bind="validation('price')" inputmode="decimal" placeholder="0.00"></label>
              <p v-if="issue?.field==='price'" id="field-error">{{issue.message}}</p>
              <label v-if="!locked">技术标签（选填）<input v-model="tags" placeholder="用逗号分隔"></label>
              <button v-else class="secondary" @click="submit()">保存新售价</button>
            </div>
            <h2><PackageOpen/>交付原件</h2>
            <label v-if="!locked" class="upload" :class="{invalid:invalidFile}">
              <CloudUpload/><b>{{chosenName || '选择 ZIP 或 PDF 文件'}}</b>
              <small v-if="selected">{{size(selected.size)}} · 保存时上传并校验</small>
              <small v-else>单个文件不超过 200 MB，保存时上传并校验</small>
              <input type="file" :aria-invalid="invalidFile" :aria-describedby="uploadWarning?'upload-hint':invalidFile?'invalid-file':undefined"
                v-bind="validation('file')" aria-label="选择原件" ref="fileInput" accept=".pdf,.zip" @change="choose">
            </label>
            <p v-if="issue?.field==='file'" id="field-error">{{issue.message}}</p>
            <p v-if="invalidFile && !locked" class="field-error" id="invalid-file">请选择非空且不超过 200 MB 的 ZIP 或 PDF</p>
            <p v-if="uploadWarning" id="upload-hint" role="alert">{{uploadWarning}}</p>
            <p v-else-if="current?.pending && !selected" role="alert">替换原件尚未完成，请重新选择文件后保存。原文件不会随新说明展示。</p>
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
            <h2><FileText/>公开介绍</h2>
            <label>文字样例<textarea v-model="meta.preview" v-bind="validation('preview')" :readonly="locked" maxlength="4000" placeholder="只填写允许公开的节选，不要粘贴原件地址"></textarea></label>
            <p v-if="issue?.field==='preview'" id="field-error">{{issue.message}}</p>
            <template v-for="[key,label,hint] in fields" :key="key">
              <label>{{label}}<input v-model="meta[key]" v-bind="validation(key)" :readonly="locked" :placeholder="hint" maxlength="4000"></label>
              <p v-if="issue?.field===key" id="field-error">{{issue.message}}</p>
            </template>
            <label class="check"><input type="checkbox" v-model="meta.approved" v-bind="validation('approved')" :disabled="locked">我已确认有权销售，文件不含密钥和个人隐私</label>
            <p v-if="issue?.field==='approved'" id="field-error">{{issue.message}}</p>
          </div>
          <aside>
            <section class="card previewCard" aria-label="买家视图预览">
              <div class="line"><b>买家视图预览</b><Monitor/></div>
              <div class="preview-main">
                <i><FileText v-if="chosenName?.toLowerCase().endsWith('.pdf')"/><FileArchive v-else/></i>
                <div><small>{{kinds[meta.kind]}}<template v-if="meta.version.trim()"> · v{{meta.version}}</template></small>
                  <h2>{{meta.title || '未命名商品'}}</h2>
                  <strong>{{validPrice?'¥'+price(fen()):'待定价'}}</strong>
                </div>
              </div>
              <dl>
                <dt>环境</dt><dd>{{meta.environment || '待填写'}}</dd>
                <dt>许可</dt><dd>{{meta.license || '待填写'}}</dd>
              </dl>
              <details><summary>查看样例与交付说明</summary>
                <div class="excerpt">{{meta.preview || '尚未填写文字样例'}}</div>
                <p>{{chosenName || '未选择原件'}}</p>
                <p v-for="[key,label] in previewFields" :key="key"><b>{{label}}</b>　{{meta[key]}}</p>
              </details>
            </section>
            <div class="card actions">
              <template v-if="!locked">
                <div class="line"><b>展示前核对</b><small>已填 {{steps.filter(s=>s.done).length}} / {{steps.length}}</small></div>
                <span v-for="step in steps" :key="step.label" :class="{checked:step.done}">
                  <Check v-if="step.done" aria-hidden="true"/><Circle v-else aria-hidden="true"/><span class="sr-only">{{step.done?'已填':'待填'}}</span>{{step.label}}
                </span>
                <button :class="complete?'primary':'secondary'" :disabled="replacementMissing" @click="submit(true)">保存并在本机展示</button>
                <button :class="complete?'secondary':'primary'" @click="submit()">保存草稿</button>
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
                <button class="primary" @click="edit(current,true)"><Plus/>新建版本草稿</button>
                <button class="secondary" v-if="current.state==='preview'" @click="run(()=>action('offline'))">普通下架</button>
                <p v-if="current.state==='offline'">{{current.reason}}</p>
                <button class="secondary" v-if="current.state==='offline'" @click="run(()=>action('preview'))">恢复本机展示</button>
                <template v-if="current.state!=='blocked'">
                  <p class="risk">停发后，已购用户也无法下载此版本。</p>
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
    <Transition name="switch"><div v-if="error || note" class="notice" :class="{error}" role="status">{{error || note}}<button class="plain" aria-label="关闭通知" @click="dismiss"><X/></button></div></Transition>
  </main>
</template>
