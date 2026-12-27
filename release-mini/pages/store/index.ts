import {catalog,Item,kinds,message} from '../../client'

type Card=Pick<Item,'id'|'kind'|'icon'|'format'|'title'|'keywords'|'price'|'version'>

Page({
  data:{
    loading:true,error:'',tabs:[{id:'all',name:'全部'},...Object.entries(kinds).map(([id,name])=>({id,name}))],
    query:'',kind:'all',items:[] as Card[],leaving:false
  },
  all:[] as Item[],
  timer:0,
  revision:0,
  async onShow(){
    const revision=++this.revision
    clearTimeout(this.timer)
    this.setData({loading:true,error:'',leaving:false})
    try{
      const items=await catalog()
      if(this.revision!==revision)return
      this.all=items
      this.filter(this.data.query,this.data.kind,false)
    }catch(error){if(this.revision===revision)this.setData({error:message(error)})}
    finally{if(this.revision===revision)this.setData({loading:false})}
  },
  onUnload(){this.revision++;clearTimeout(this.timer)},
  filter(query:string,kind:string,animate=true){
    clearTimeout(this.timer)
    const term=query.trim().toLowerCase()
    const items=this.all.filter(item=>(kind==='all'||kind===item.kind)&&
      [item.title,...item.tags].some(word=>word.toLowerCase().includes(term)))
      .map(({id,kind,icon,format,title,keywords,price,version})=>({id,kind,icon,format,title,keywords,price,version}))
    if(!animate)return this.setData({query,kind,items,leaving:false})
    this.setData({query,kind,leaving:true})
    this.timer=setTimeout(()=>this.setData({items,leaving:false}),110)
  },
  search(e:WechatMiniprogram.Input){this.filter(e.detail.value,this.data.kind)},
  tab(e:WechatMiniprogram.TouchEvent){this.filter(this.data.query,e.currentTarget.dataset.id)},
  clear(){this.filter('','all')},
  open(e:WechatMiniprogram.TouchEvent){
    wx.navigateTo({url:'/pages/detail/index?id='+encodeURIComponent(e.currentTarget.dataset.id)})
  }
})
