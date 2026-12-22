import { cards, display } from '../../catalog'
import { demo } from '../../demo'

Page({
  data: { card: null as ReturnType<typeof display> | null, owned: false },
  onLoad({id}) {
    const card = cards.find(item => item.id === id)
    this.setData({card: card ? display(card) : null})
  },
  onShow() {
    const card = this.data.card
    if (card) this.setData({owned: demo.owns(card.id)})
  },
  buy() {
    const card = this.data.card
    if (!card) return
    wx.showModal({
      title: '确认模拟购买',
      content: card.title + '　¥' + card.price + '\n仅演示解锁流程，不会扣款或交付真实文件。',
      confirmText: '模拟购买',
      success: result => {
        if (!result.confirm) return
        demo.buy(card.id)
        this.setData({owned: true})
        wx.showToast({title: '已加入已购', icon: 'success'})
      }
    })
  },
  download() {
    wx.navigateTo({url: '/pages/confirm/index?id=' + this.data.card!.id})
  }
})
