import { cards, display, filterItems, Kind, localCards, LocalCard } from '../../catalog'
import { demo } from '../../demo'

const tabs = [
  { id: 'all', name: '全部' }, { id: 'project', name: '项目源码' },
  { id: 'interview', name: '面试题库' }, { id: 'other', name: '其他资料' }
]

Page({
  data: {
    local: false, devtools: false, loading: false, loadError: false,
    leaving: false, tabs, query: '', kind: 'all' as Kind | 'all', featured: cards[0],
    items: [] as (ReturnType<typeof display> & { owned: boolean })[]
  },
  timer: 0,
  onUnload() {
    clearTimeout(this.timer)
  },
  onShow() {
    this.setData({devtools: wx.getDeviceInfo().platform === 'devtools'})
    if (this.data.local) this.loadLocal()
    else this.refresh(this.data.query, this.data.kind, false)
  },
  loadLocal() {
    if (!this.data.devtools || this.data.loading) return
    clearTimeout(this.timer)
    this.setData({local:true, loading:true, loadError:false, items:[], leaving:false, query:'', kind:'all'})
    localCards.length = 0
    const fail = () => this.setData({loading:false,loadError:true})
    wx.request<LocalCard[]>({
      url:'http://127.0.0.1:3217/catalog',timeout:4000,
      success: res => {
        if (res.statusCode !== 200 || !Array.isArray(res.data)) return fail()
        localCards.push(...res.data)
        this.setData({loading:false})
        this.refresh(this.data.query,this.data.kind,false)
      },
      fail
    })
  },
  useDemo() {
    if (this.data.loading) return
    this.setData({local:false,loadError:false})
    this.refresh('','all',false)
  },
  refresh(query: string, kind: Kind | 'all', animate = true) {
    clearTimeout(this.timer)
    const items = filterItems(this.data.local ? localCards : cards, query, kind).map(c => ({...display(c), owned: demo.owns(c.id)}))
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
    wx.navigateTo({url: '/pages/detail/index?id=' + encodeURIComponent(e.currentTarget.dataset.id) + (this.data.local ? '&local=1' : '')})
  }
})
