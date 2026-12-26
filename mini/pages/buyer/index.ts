const labels={paid:'已支付',refunded:'已退款',support:'已停发，请联系店主',refunding:'退款中',pending:'待支付',closing:'关单中',closed:'已关闭',review:'待复核'}
type Row={id:string;title:string;version:string;filename:string;state:keyof typeof labels;readable:boolean}
type Submit={detail:{value:Record<string,string>}}

Page({
  port:'',token:'',
  data:{rows:[] as Row[],labels,chosen:null as Row|null,busy:false,connected:false,session:'',message:''},
  connect(e:Submit){
    if(wx.getDeviceInfo().platform!=='devtools'||this.data.busy)return
    const match=/^(\d{1,5}):([a-f0-9]{32})$/.exec(e.detail.value.key.trim())
    if(!match||Number(match[1])>65535)return this.setData({message:'请粘贴终端中的买家连接码'})
    this.port=match[1]
    this.token=match[2]
    this.load()
  },
  load(){
    if(!this.token||this.data.busy)return
    this.setData({busy:true,message:'',rows:[]})
    wx.request<Row[]>({
      url:'http://127.0.0.1:'+this.port+'/me/orders',header:{Authorization:'Bearer '+this.token},timeout:5000,
      success:res=>{
        if(res.statusCode!==200||!Array.isArray(res.data))return this.failed()
        this.setData({busy:false,connected:true,rows:res.data})
      },
      fail:()=>this.failed()
    })
  },
  failed(){
    this.disconnect()
    this.setData({message:'连接失败，请检查演示服务和买家连接码'})
  },
  disconnect(){
    this.token=this.port=''
    this.setData({rows:[],busy:false,connected:false,chosen:null,session:'',message:''})
  },
  choose(e:WechatMiniprogram.TouchEvent){
    const chosen=this.data.rows.find(r=>r.id===e.currentTarget.dataset.id&&r.readable)
    if(chosen)this.setData({chosen,session:'',message:''})
  },
  cancel(){
    this.setData({chosen:null,session:'',message:''})
  },
  scan(){
    this.setData({session:'',message:''})
    wx.scanCode({scanType:['qrCode'],success:res=>{
      const match=/^zhizhan:([a-f0-9]{32})$/.exec(res.result)
      if(match)this.setData({session:match[1]})
      else this.setData({message:'请扫描知栈电脑下载页的二维码'})
    },fail:()=>this.setData({message:'未扫码，可手动粘贴请求编号'})})
  },
  authorize(e:Submit){
    const {chosen,busy}=this.data
    if(!chosen||busy||!this.token)return
    const {session,code}=e.detail.value
    if(!/^[a-f0-9]{32}$/.test(session)||!/^\d{4}$/.test(code))
      return this.setData({message:'请核对请求编号和四位校验码'})
    this.setData({busy:true,message:''})
    wx.request<{ok:boolean}>({
      url:'http://127.0.0.1:'+this.port+'/me/downloads/'+session+'/confirm',
      method:'POST',header:{Authorization:'Bearer '+this.token},timeout:5000,data:{order:chosen.id,code},
      success:res=>{
        if(res.statusCode!==200||!res.data.ok)
          return this.setData({busy:false,message:'未授权，请核对订单权限、二维码及校验码'})
        this.setData({chosen:null,session:'',busy:false,message:'授权成功，请在原电脑窗口下载'})
      },
      fail:()=>this.setData({busy:false,message:'连接中断，请先查看电脑端是否已获得授权'})
    })
  }
})
