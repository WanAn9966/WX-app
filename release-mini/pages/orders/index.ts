import {agree,canPay,catalog,Item,message,money,Order,orders,platform,purchase,statuses,update} from '../../client'

type Row=Order&{amount:string;resume:boolean}
Page({
  sale:[] as Item[],
  data:{rows:[] as Row[],busy:false,error:'',statuses,copyId:'',copyFailed:false,activeId:'',operation:''},
  revision:0,
  onUnload(){this.revision++},
  async refresh(revision:number){
    this.sale=[]
    const rows=(await orders()).map(row=>({...row,amount:money(row.price),resume:false}))
    if(revision!==this.revision)return
    this.setData({rows,copyId:''})
    if(!rows.some(row=>row.state==='pending')||!canPay())return
    const items=await catalog()
    if(revision!==this.revision)return
    this.sale=items
    this.setData({rows:rows.map(row=>({...row,resume:row.state==='pending'&&row.platform===platform()&&
      this.sale.some(item=>item.id===row.product&&item.versionId===row.versionId&&item.purchasable)}))})
  },
  async onShow(){
    if(this.data.operation)return
    const revision=++this.revision
    this.setData({busy:true,error:'',rows:[],copyId:''})
    try{await this.refresh(revision)}
    catch(error){if(revision===this.revision)this.setData({error:message(error)})}
    finally{if(revision===this.revision)this.setData({busy:false})}
  },
  async action(e:WechatMiniprogram.TouchEvent){
    const {id,action}=e.currentTarget.dataset
    const row=this.data.rows.find(order=>order.id===id)
    if(!row)return
    if(action==='copy')return wx.setClipboardData({
      data:row.id,
      success:()=>this.setData({copyId:id,copyFailed:false}),
      fail:()=>this.setData({copyId:id,copyFailed:true})
    })
    if(this.data.busy||(action==='resume'&&!row.resume))return
    this.setData({busy:true,error:'',activeId:id,operation:action})
    try{
      try{
        if(action==='cancel'){
          if(!await agree('申请取消订单',row.title+' · v'+row.version+'\n订单可能仍在确认中，平台确认未付款并关闭后才能重新下单','确认取消'))return
          await update(id,'cancel')
        }else if(action==='resume'){
          const item=this.sale.find(item=>item.id===row.product&&item.versionId===row.versionId&&item.purchasable)
          if(!item)return
          await purchase(item,row)
        }else await update(id,'sync')
      }catch(error){this.setData({error:message(error)})}
      await this.refresh(this.revision)
    }catch(error){
      const detail=message(error)
      const previous=this.data.error
      this.setData({
        rows:this.data.rows.map(item=>({...item,resume:false})),
        error:'订单信息未更新，请稍后核对。'+(previous&&previous!==detail?previous+'。':'')+detail
      })
    }finally{this.setData({busy:false,activeId:'',operation:''})}
  }
})
