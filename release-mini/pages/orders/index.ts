import {agree,canPay,catalog,Item,message,money,Order,orders,platform,purchase,statuses,update} from '../../client'

type Row=Order&{amount:string;resume:boolean}
Page({
  sale:[] as Item[],
  data:{rows:[] as Row[],busy:false,error:'',statuses,copyId:'',copyFailed:false,activeId:'',operation:''},
  async refresh(){
    this.sale=[]
    this.setData({rows:[],copyId:''})
    const rows=(await orders()).map(row=>({...row,amount:money(row.price),resume:false}))
    this.setData({rows})
    if(!rows.some(row=>row.state==='pending')||!canPay())return
    this.sale=await catalog()
    this.setData({rows:rows.map(row=>({...row,resume:row.state==='pending'&&row.platform===platform()&&
      this.sale.some(item=>item.id===row.product&&item.versionId===row.versionId&&item.purchasable)}))})
  },
  async onShow(){
    if(this.data.busy)return
    this.setData({busy:true,error:''})
    try{await this.refresh()}
    catch(error){this.setData({error:message(error)})}
    finally{this.setData({busy:false})}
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
      if(action==='cancel'){
        if(!await agree('申请取消订单',row.title+' · v'+row.version+'\n订单可能仍在确认中，平台确认未付款并关闭后才能重新下单','确认取消'))return
        await update(id,'cancel')
      }else if(action==='resume'){
        const item=this.sale.find(item=>item.id===row.product&&item.versionId===row.versionId&&item.purchasable)
        if(!item)return
        await purchase(item,row)
      }else await update(id,'sync')
      await this.refresh()
    }catch(error){
      this.setData({error:message(error)})
      try{await this.refresh()}
      catch(refreshError){this.setData({error:message(error)+'。刷新失败，'+message(refreshError)})}
    }finally{this.setData({busy:false,activeId:'',operation:''})}
  }
})
