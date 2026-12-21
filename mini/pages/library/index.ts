import { display } from '../../catalog'
import { demo } from '../../demo'

Page({
  data: { items: [] as ReturnType<typeof display>[] },
  onShow() {
    this.setData({items: demo.orders.map(order => order.card)})
  },
  download(e: WechatMiniprogram.TouchEvent) {
    wx.navigateTo({url: '/pages/confirm/index?id=' + e.currentTarget.dataset.id})
  },
  orders() {
    wx.navigateTo({url: '/pages/orders/index'})
  },
  shop() {
    wx.switchTab({url: '/pages/store/index'})
  }
})
