import { cards, display, filterItems, Kind } from '../../catalog'
import { demo } from '../../demo'

const tabs = [
  { id: 'all', name: '全部' }, { id: 'project', name: '项目源码' },
  { id: 'interview', name: '面试题库' }, { id: 'other', name: '其他资料' }
]

Page({
  data: {
    leaving: false, tabs, query: '', kind: 'all' as Kind | 'all', featured: cards[0],
    items: [] as (ReturnType<typeof display> & { owned: boolean })[]
  },
  timer: 0,
  onUnload() {
    clearTimeout(this.timer)
  },
  onShow() {
    this.refresh(this.data.query, this.data.kind, false)
  },
  refresh(query: string, kind: Kind | 'all', animate = true) {
    clearTimeout(this.timer)
    const items = filterItems(cards, query, kind).map(c => ({...display(c), owned: demo.owns(c.id)}))
    if (!animate) {
      this.setData({query, kind, items, leaving: false})
      return
    }
    this.setData({query, kind, leaving: true})
    this.timer = setTimeout(() => this.setData({items, leaving: false}), 110)
  },
  search(e: WechatMiniprogram.Input) {
    this.refresh(e.detail.value, this.data.kind)
  },
  filter(e: WechatMiniprogram.TouchEvent) {
    this.refresh(this.data.query, e.currentTarget.dataset.id)
  },
  clear() {
    this.refresh('', 'all')
  },
  open(e: WechatMiniprogram.TouchEvent) {
    wx.navigateTo({url: '/pages/detail/index?id=' + e.currentTarget.dataset.id})
  }
})
