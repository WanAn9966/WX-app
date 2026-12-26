import {account,message,Order,orders,pickup} from '../../client'

Page({
  data:{pickup,order:null as Order|null,session:'',busy:false,done:false,error:''},
  async onLoad({id}){
    try{
      const order=(await orders()).find(row=>row.id===id&&row.readable)
      if(!order)throw new Error('此订单暂无下载权限，请核对订单记录')
      this.setData({order})
    }catch(error){this.setData({error:message(error)})}
  },
  copy(){wx.setClipboardData({data:pickup})},
  scan(){
    if(!this.data.order||this.data.busy)return
    this.setData({session:'',error:'',busy:true})
    wx.scanCode({scanType:['qrCode'],success:res=>{
      const match=/^zhizhan:([0-9a-f]{32})$/.exec(res.result)
      if(match)this.setData({session:match[1],busy:false})
      else this.setData({error:'请扫描知栈电脑下载页的二维码',busy:false})
    },fail:()=>this.setData({error:'未识别二维码，请重新扫描',busy:false})})
  },
  cancel(){this.setData({session:'',error:''})},
  async authorize(e:{detail:{value:{code:string}}}){
    const {order,session,busy}=this.data
    if(!order||!session||busy)return
    const code=e.detail.value.code
    if(!/^\d{4}$/.test(code))return this.setData({error:'请输入电脑显示的四位校验码'})
    this.setData({busy:true,error:''})
    try{
      const result=await account<{ok:boolean}>('/me/downloads/'+session+'/confirm',{order:order.id,code})
      if(!result.ok)throw new Error('授权未完成，请查看电脑端状态')
      this.setData({session:'',done:true})
    }catch(error){this.setData({session:'',error:message(error)+'，请核对电脑端状态后重试'})}
    finally{this.setData({busy:false})}
  },
  back(){wx.switchTab({url:'/pages/library/index'})}
})
