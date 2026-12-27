import {account,message,Order,orders,pickup} from '../../client'

async function readableOrder(id:string){
  const order=(await orders()).find(row=>row.id===id)
  if(!order)throw new Error('找不到这笔订单，请核对购买时使用的微信账号')
  if(!order.readable)throw new Error(order.reason?order.reason:'此订单暂无下载权限，请到全部订单核对状态')
  return order
}

Page({
  data:{pickup,order:null as Order|null,session:'',busy:false,done:false,error:'',copyState:''},
  async onLoad({id}){
    if(!id)return this.setData({error:'缺少订单号，请返回已购选择资料'})
    try{this.setData({order:await readableOrder(id)})}
    catch(error){this.setData({error:message(error)})}
  },
  copy(){
    wx.setClipboardData({
      data:pickup,
      success:()=>this.setData({copyState:'copied'}),
      fail:()=>this.setData({copyState:'failed'})
    })
  },
  scan(){
    if(!this.data.order||this.data.busy||this.data.session||this.data.done)return
    this.setData({error:'',busy:true,copyState:''})
    wx.scanCode({scanType:['qrCode'],success:res=>{
      const match=/^zhizhan:([0-9a-f]{32})$/.exec(res.result)
      if(match)this.setData({session:match[1],busy:false})
      else this.setData({error:'请扫描程序员藏宝阁电脑下载页的二维码',busy:false})
    },fail:()=>this.setData({error:'未识别二维码，请重新扫描',busy:false})})
  },
  cancel(){if(!this.data.busy)this.setData({session:'',error:''})},
  editCode(){if(this.data.session&&this.data.error)this.setData({error:''})},
  async authorize(e:{detail:{value:{code:string}}}){
    const {order,session,busy,done}=this.data
    if(!order||!session||busy||done)return
    const code=e.detail.value.code
    if(!/^\d{4}$/.test(code))return this.setData({error:'请输入电脑显示的四位校验码'})
    this.setData({busy:true,error:''})
    try{
      const result=await account<{ok:boolean}>('/me/downloads/'+session+'/confirm',{order:order.id,code})
      if(!result.ok)throw new Error('未能确认授权结果')
      this.setData({session:'',done:true})
    }catch(error){
      try{
        const current=await readableOrder(order.id)
        this.setData({session:'',order:current,error:message(error)+'。请先查看原浏览器，若未授权，刷新二维码后重新扫码'})
      }catch(checkError){this.setData({session:'',order:null,error:message(checkError)})}
    }
    finally{this.setData({busy:false})}
  },
  back(){wx.switchTab({url:'/pages/library/index'})}
})
