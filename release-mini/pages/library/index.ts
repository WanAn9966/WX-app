import {message,Order,orders,statuses,unsettled,update} from '../../client'

Page({
  data:{items:[] as Order[],busy:false,error:'',pending:false,support:false,statuses},
  revision:0,
  onUnload(){this.revision++},
  async onShow(){
    const revision=++this.revision
    this.setData({busy:true,error:'',items:[],pending:false,support:false})
    try{
      let rows=await orders()
      if(revision!==this.revision)return
      const pending=rows.filter(unsettled)
      if(pending.length){
        const checked=await Promise.allSettled(pending.map(row=>update(row.id,'sync')))
        if(revision!==this.revision)return
        rows=await orders()
        if(revision!==this.revision)return
        if(checked.some((res,i)=>res.status==='rejected'&&rows.some(row=>row.id===pending[i].id&&unsettled(row))))
          this.setData({error:'有订单尚未核实，请稍后刷新'})
      }
      this.setData({
        items:rows.filter(row=>row.readable),
        pending:rows.some(row=>!row.readable&&unsettled(row)),
        support:rows.some(row=>row.state==='support')
      })
    }catch(error){if(revision===this.revision)this.setData({error:message(error)})}
    finally{if(revision===this.revision)this.setData({busy:false})}
  },
  download(e:WechatMiniprogram.TouchEvent){
    wx.navigateTo({url:'/pages/confirm/index?id='+encodeURIComponent(e.currentTarget.dataset.id)})
  },
  orders(){wx.navigateTo({url:'/pages/orders/index'})},
  shop(){wx.switchTab({url:'/pages/store/index'})}
})
