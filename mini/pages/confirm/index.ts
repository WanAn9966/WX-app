import { display, getCard } from '../../catalog'
import { demo } from '../../demo'

Page({
  timer: 0,
  data: { leaving: false, card: null as ReturnType<typeof display> | null, stage: 'start', code: '' },
  onLoad({id}) {
    if (!id || !demo.owns(id)) return
    this.setData({card: display(getCard(id))})
  },
  change(stage: string, code: string) {
    this.setData({leaving: true})
    this.timer = setTimeout(() => this.setData({stage, code, leaving: false}), 110)
  },
  scan() {
    if (this.data.leaving) return
    const code = demo.scan(this.data.card!.id, Date.now())
    this.change('match', code)
  },
  cancel() {
    if (this.data.leaving) return
    demo.cancel()
    this.change('start', '')
  },
  authorize() {
    if (this.data.leaving) return
    if (demo.confirm(this.data.card!.id, Date.now())) this.change('ready', '')
    else this.expired()
  },
  take() {
    if (this.data.leaving) return
    if (demo.take(this.data.card!.id, Date.now())) this.change('done', '')
    else this.expired()
  },
  expired() {
    this.cancel()
    wx.showToast({title: '授权已失效，请重新扫码', icon: 'none'})
  },
  onUnload() {
    clearTimeout(this.timer)
    demo.cancel()
  },
  library() {
    wx.switchTab({url: '/pages/library/index'})
  }
})
