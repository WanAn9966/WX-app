import type {Order} from './orders'

export function startReconciliation(
  orders:(recent:boolean)=>Promise<Order[]>,
  sync:(order:Order)=>Promise<void>,
  report:(error:unknown)=>void
){
  let stopped=false
  function schedule(recent:boolean,delay:number){
    let running=false
    return setInterval(async()=>{
      if(running)return
      running=true
      try{
        for(const order of await orders(recent)){
          if(stopped)return
          try{await sync(order)}catch(error){report(error)}
        }
      }catch(error){report(error)}
      finally{running=false}
    },delay)
  }
  const fast=schedule(true,5000),full=schedule(false,300000)
  return ()=>{stopped=true;clearInterval(fast);clearInterval(full)}
}
