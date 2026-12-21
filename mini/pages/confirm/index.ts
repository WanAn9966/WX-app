import { display, getCard } from '../../catalog'
import { demo } from '../../demo'

Page({
  data: { card: null as ReturnType<typeof display> | null, stage: 'start', code: '' },
  onLoad({id}) {
    if (!id || !demo.owns(id)) return
    this.setData({card: display(getCard(id))})
  },
  scan() {
    const code = demo.scan(this.data.card!.id, Date.now())
    this.setData({stage: 'match', code})
  },
  cancel() {
    demo.cancel()
    this.setData({stage: 'start', code: ''})
  },
  authorize() {
    if (demo.confirm(this.data.card!.id, Date.now())) this.setData({stage: 'ready'})
    else this.expired()
  },
  take() {
    if (demo.take(this.data.card!.id, Date.now())) this.setData({stage: 'done'})
    else this.expired()
  },
  expired() {
    this.cancel()
    wx.showToast({title: '授权已失效，请重新扫码', icon: 'none'})
  },
  onUnload() {
    demo.cancel()
  },
  library() {
    wx.switchTab({url: '/pages/library/index'})
  }
})
