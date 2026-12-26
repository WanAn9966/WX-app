import {canPay,catalog,Item,message,Order,orders,purchase,signedIn,statuses} from '../../client'

Page({
  id:'',
  data:{item:null as Item|null,owned:null as Order|null,busy:false,loading:true,error:'',payable:false},
  onLoad({id}){if(id)this.id=id},
  async onShow(){
    if(this.data.busy)return
    this.setData({loading:true,error:'',owned:null,item:null})
    try{
      const item=(await catalog()).find(item=>item.id===this.id)
      if(!item)throw new Error('资料已下架，请到已购查看购买记录')
      this.setData({item,payable:item.purchasable&&canPay()})
      if(signedIn()){
        const owned=(await orders()).find(row=>row.product===this.id&&row.readable)
        if(owned)this.setData({owned})
      }
    }catch(error){this.setData({error:message(error)})}
    finally{this.setData({loading:false})}
  },
  async buy(){
    const {busy,item,payable,owned}=this.data
    if(busy||!item||!payable||owned)return
    this.setData({busy:true,error:''})
    try{
      const row=await purchase(item)
      if(row?.readable)this.setData({owned:row})
      else if(row)this.setData({error:statuses[row.state]})
    }catch(error){this.setData({error:message(error)})}
    finally{this.setData({busy:false})}
  },
  download(){
    if(this.data.owned)wx.navigateTo({url:'/pages/confirm/index?id='+encodeURIComponent(this.data.owned.id)})
  },
  orders(){wx.navigateTo({url:'/pages/orders/index'})}
})
