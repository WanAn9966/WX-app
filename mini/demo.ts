import { getCard, display } from './catalog'

type Order = { number: string; card: ReturnType<typeof display> }
type Session = { id: string; stage: 'match' | 'ready'; expires: number }

// Only models the offline walkthrough. Never use these states as payment evidence.
export class Demo {
  orders: Order[] = []
  private session?: Session

  owns(id: string) {
    return this.orders.some(order => order.card.id === id)
  }

  buy(id: string) {
    if (this.owns(id)) return
    const card = display(getCard(id))
    this.orders.unshift({ number: 'DEMO-00' + (this.orders.length + 1), card })
  }

  scan(id: string, now: number) {
    if (!this.owns(id)) throw new Error('请先模拟购买')
    this.session = { id, stage: 'match', expires: now + 120000 }
    return '6284'
  }

  confirm(id: string, now: number) {
    const s = this.session
    if (!s || s.id !== id || s.stage !== 'match' || now >= s.expires) return false
    this.session = { id, stage: 'ready', expires: now + 300000 }
    return true
  }

  take(id: string, now: number) {
    const s = this.session
    if (!s || s.id !== id || s.stage !== 'ready' || now >= s.expires) return false
    this.cancel()
    return true
  }

  cancel() {
    this.session = undefined
  }

  reset() {
    this.cancel()
    this.orders = []
  }
}

export const demo = new Demo()
