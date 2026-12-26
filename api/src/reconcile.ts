import type {orderBook,Order} from './orders'
import type {VerifiedEvent} from './events'

// The channel adapter must confirm closure before returning a closed event.
export function startReconciliation(
  book:ReturnType<typeof orderBook>,
  lookup:(order:Order)=>Promise<VerifiedEvent|null>,
  report:(error:unknown)=>void
){
  let running=false
  const timer=setInterval(async()=>{
    if(running) return
    running=true
    try {
      for(const order of await book.unsettled()){
        try {
          const event=await lookup(order)
          if(event){
            if(event.orderId!==order.id) throw new Error('查单结果与请求不匹配')
            await book.applyVerified(event)
          }
        } catch(error){report(error)}
      }
    } catch(error){report(error)}
    finally {running=false}
  },300000)
  return ()=>clearInterval(timer)
}
