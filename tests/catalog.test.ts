import { describe, expect, it } from 'vitest'
import { cards, filterItems } from '../mini/catalog'
import { Demo } from '../mini/demo'

describe('公开资料', () => {
  it('组合标题、标签和分类，不受大小写和首尾空格影响', () => {
    expect(filterItems(cards, ' JAVA ', 'interview').map(x => x.id)).toEqual(['java'])
    expect(filterItems(cards, 'spring', 'all').map(x => x.id)).toEqual(['campus'])
    expect(filterItems(cards, '二手', 'all').map(x => x.id)).toEqual(['campus'])
    expect(filterItems(cards, 'Java', 'other')).toEqual([])
  })
  it('清空筛选按最新上架排序，不修改原列表', () => {
    const copy = [...cards].reverse()
    const before = copy.map(x => x.id)
    expect(filterItems(copy, ' ', 'all').map(x => x.id)).toEqual(['campus','java','library','mysql','network'])
    expect(copy.map(x => x.id)).toEqual(before)
  })
  it('仅含公开展示字段，示例价格使用整数分', () => {
    for (const c of cards) {
      expect(Object.keys(c).sort()).toEqual(['id','kind','title','tags','preview','audience','contents','filename','version','bytes','priceFen','publishedAt','environment','icon','tone'].sort())
      expect(JSON.stringify(c)).not.toMatch(/https?:|cloud:\/\//)
    }
    expect(cards[0].priceFen).toBe(2990)
    expect(cards[1].priceFen).toBe(990)
  })
})

describe('离线演示', () => {
  it('重复点击只生成一笔已解锁订单，重置后清空', () => {
    const demo = new Demo()
    demo.buy('campus')
    demo.buy('campus')
    expect(demo.orders).toHaveLength(1)
    expect(demo.orders[0].card.filename).toBe('campus-v1.zip')
    expect(demo.owns('campus')).toBe(true)
    expect(new Demo().orders).toEqual([])
    demo.reset()
    expect(demo.owns('campus')).toBe(false)
    expect(demo.orders).toEqual([])
  })
  it('拒绝无效商品或未购买的模拟授权', () => {
    const demo = new Demo()
    expect(() => demo.buy('removed')).toThrow()
    expect(() => demo.scan('campus', 0)).toThrow()
  })
  it('取消、过期或换商品后不可沿用此前确认', () => {
    const demo = new Demo()
    demo.buy('campus')
    demo.buy('java')
    demo.scan('campus', 0)
    demo.cancel()
    expect(demo.confirm('campus', 1)).toBe(false)
    demo.scan('campus', 0)
    expect(demo.confirm('java', 1)).toBe(false)
    expect(demo.confirm('campus', 120000)).toBe(false)
  })
  it('模拟领取限一次，过期后可重新扫码，重置时撤销授权', () => {
    const demo = new Demo()
    demo.buy('java')
    expect(demo.scan('java', 0)).toMatch(/^\d{4}$/)
    expect(demo.confirm('java', 119999)).toBe(true)
    expect(demo.take('java', 419999)).toBe(false)
    demo.scan('java', 500000)
    expect(demo.confirm('java', 500001)).toBe(true)
    expect(demo.take('java', 500002)).toBe(true)
    expect(demo.take('java', 500003)).toBe(false)
    demo.scan('java', 600000)
    demo.reset()
    expect(demo.confirm('java', 600001)).toBe(false)
  })
})
