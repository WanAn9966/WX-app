import {catalog,Item,kinds,message} from '../../client'

function excerpt(text:string){
  const chars=[...text]
  return chars.length>36?chars.slice(0,36).join('')+'…':text
}

function card({id,kind,icon,format,title,keywords,price,version,size,environment,license}:Item){
  return {id,kind,icon,format,title,keywords,price,version,size,environment:excerpt(environment),license:excerpt(license)}
}

Page({
  data:{
    loading:true,error:'',tabs:[{id:'all',name:'全部'},...Object.entries(kinds).map(([id,name])=>({id,name}))],
    query:'',kind:'all',items:[] as ReturnType<typeof card>[]
  },
  all:[] as Item[],
  revision:0,
  async onShow(){
    const revision=++this.revision
    this.setData({loading:true,error:''})
    try{
      const items=await catalog()
      if(this.revision!==revision)return
      this.all=items
      this.filter(this.data.query,this.data.kind)
    }catch(error){if(this.revision===revision)this.setData({error:message(error)})}
    finally{if(this.revision===revision)this.setData({loading:false})}
  },
  onUnload(){this.revision++},
  filter(query:string,kind:string){
    const term=query.trim().toLowerCase()
    const items=this.all.filter(item=>(kind==='all'||kind===item.kind)&&
      [item.title,...item.tags].some(word=>word.toLowerCase().includes(term))).map(card)
    this.setData({query,kind,items})
  },
  search(e:WechatMiniprogram.Input){this.filter(e.detail.value,this.data.kind)},
  tab(e:WechatMiniprogram.TouchEvent){this.filter(this.data.query,e.currentTarget.dataset.id)},
  clear(){this.filter('','all')},
  open(e:WechatMiniprogram.TouchEvent){
    wx.navigateTo({url:'/pages/detail/index?id='+encodeURIComponent(e.currentTarget.dataset.id)})
  }
})
