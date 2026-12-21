import { cards, display, filterItems, Kind } from '../../catalog'
import { demo } from '../../demo'

const tabs = [
  { id: 'all', name: '全部' }, { id: 'project', name: '项目源码' },
  { id: 'interview', name: '面试题库' }, { id: 'other', name: '其他资料' }
]

Page({
  data: {
    tabs, query: '', kind: 'all' as Kind | 'all', featured: cards[0],
    items: [] as (ReturnType<typeof display> & { owned: boolean })[]
  },
  onShow() {
    this.refresh(this.data.query, this.data.kind)
  },
  refresh(query: string, kind: Kind | 'all') {
    const items = filterItems(cards, query, kind).map(c => ({...display(c), owned: demo.owns(c.id)}))
    this.setData({query, kind, items})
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
