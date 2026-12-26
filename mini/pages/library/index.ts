import { display } from '../../catalog'
import { demo } from '../../demo'

Page({
  data: { devtools:false, items: [] as ReturnType<typeof display>[] },
  onShow() {
    this.setData({devtools:wx.getDeviceInfo().platform==='devtools',items: demo.orders.map(order => order.card)})
  },
  download(e: WechatMiniprogram.TouchEvent) {
    wx.navigateTo({url: '/pages/confirm/index?id=' + e.currentTarget.dataset.id})
  },
  buyer(){
    wx.navigateTo({url:'/pages/buyer/index'})
  },
  orders() {
    wx.navigateTo({url: '/pages/orders/index'})
  },
  shop() {
    wx.switchTab({url: '/pages/store/index'})
  }
})
