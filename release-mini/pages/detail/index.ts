import {activeOrder,canPay,catalog,Item,message,money,Order,orders,purchase,signedIn,statuses,syncOrders,unsettled} from '../../client'

function orderMessage(row:Order){
  const reason=row.reason?row.reason:statuses[row.state]
  return '订单 '+row.id+' · v'+row.version+' '+reason
}

Page({
  id:'',
  revision:0,
  data:{item:null as Item|null,owned:null as (Order&{amount:string})|null,busy:false,loading:true,error:'',payable:false},
  onLoad({id}){if(id)this.id=id},
  onUnload(){this.revision++},
  async onShow(){
    if(this.data.busy)return
    const revision=++this.revision
    this.setData({loading:true,error:'',owned:null,item:null,payable:false})
    try{
      const item=(await catalog()).find(item=>item.id===this.id)
      if(this.revision!==revision)return
      if(!item)throw new Error('资料已下架，请到已购查看购买记录')
      this.setData({item})
      if(signedIn()){
        let row=activeOrder(await orders(),this.id)
        if(this.revision!==revision)return
        if(row&&!row.readable&&unsettled(row))row=activeOrder(await syncOrders(row.id),this.id)
        if(this.revision!==revision)return
        if(row?.readable)return this.setData({owned:{...row,amount:money(row.price)}})
        if(row)return this.setData({error:orderMessage(row)+'，请勿重复支付'})
      }
      this.setData({payable:item.purchasable&&canPay()})
    }catch(error){if(this.revision===revision)this.setData({error:message(error)})}
    finally{if(this.revision===revision)this.setData({loading:false})}
  },
  async buy(){
    const {busy,item,payable,owned}=this.data
    if(busy||!item||!payable||owned)return
    this.setData({busy:true,error:''})
    try{
      const row=await purchase(item)
      if(row?.readable)this.setData({owned:{...row,amount:money(row.price)},payable:false})
      else if(row)this.setData({error:orderMessage(row),payable:row.state==='closed'||row.state==='refunded'})
    }catch(error){this.setData({error:message(error),payable:false})}
    finally{this.setData({busy:false})}
  },
  download(){
    if(this.data.owned)wx.navigateTo({url:'/pages/confirm/index?id='+encodeURIComponent(this.data.owned.id)})
  },
  orders(){wx.navigateTo({url:'/pages/orders/index'})}
})
