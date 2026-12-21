import { demo } from '../../demo'

Page({
  data: { orders: demo.orders },
  onShow() {
    this.setData({orders: [...demo.orders]})
  },
  reset() {
    wx.showModal({
      title: '重置演示',
      content: '清空本次演示的订单与扫码授权？',
      confirmText: '清空',
      success: result => {
        if (!result.confirm) return
        demo.reset()
        this.setData({orders: []})
        wx.switchTab({url: '/pages/library/index'})
      }
    })
  }
})
