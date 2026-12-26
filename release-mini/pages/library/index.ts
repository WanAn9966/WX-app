import {message,Order,orders,unsettled,update} from '../../client'

Page({
  data:{items:[] as Order[],busy:false,error:'',pending:false},
  async onShow(){
    if(this.data.busy)return
    this.setData({busy:true,error:'',items:[]})
    try{
      let rows=await orders()
      const pending=rows.filter(unsettled)
      if(pending.length){
        const checked=await Promise.allSettled(pending.map(row=>update(row.id,'sync')))
        if(checked.some(res=>res.status==='rejected'))this.setData({error:'有订单尚未核实，请稍后刷新'})
        rows=await orders()
      }
      this.setData({items:rows.filter(row=>row.readable),pending:rows.some(unsettled)})
    }catch(error){this.setData({error:message(error)})}
    finally{this.setData({busy:false})}
  },
  download(e:WechatMiniprogram.TouchEvent){
    wx.navigateTo({url:'/pages/confirm/index?id='+encodeURIComponent(e.currentTarget.dataset.id)})
  },
  orders(){wx.navigateTo({url:'/pages/orders/index'})},
  shop(){wx.switchTab({url:'/pages/store/index'})}
})
