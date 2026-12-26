import {catalog,Item,kinds,message} from '../../client'

Page({
  data:{
    loading:true,error:'',tabs:[{id:'all',name:'全部'},...Object.entries(kinds).map(([id,name])=>({id,name}))],
    query:'',kind:'all',items:[] as Item[],leaving:false
  },
  all:[] as Item[],
  timer:0,
  async onShow(){
    clearTimeout(this.timer)
    this.setData({loading:true,error:'',leaving:false})
    try{
      this.all=await catalog()
      this.filter(this.data.query,this.data.kind,false)
    }catch(error){this.setData({error:message(error)})}
    finally{this.setData({loading:false})}
  },
  onUnload(){clearTimeout(this.timer)},
  filter(query:string,kind:string,animate=true){
    clearTimeout(this.timer)
    const term=query.trim().toLowerCase()
    const items=this.all.filter(item=>(kind==='all'||kind===item.kind)&&
      [item.title,...item.tags].some(word=>word.toLowerCase().includes(term)))
    if(!animate)return this.setData({query,kind,items})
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
