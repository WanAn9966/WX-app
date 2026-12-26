import {test,expect} from 'playwright/test'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createApp} from '../api/src/app'
import {readFile} from 'node:fs/promises'
import {zipSync} from 'fflate'
import type {Release} from '../api/src/release'
import jsQR from 'jsqr'
import {seed} from './order-sample'

test('店主按商品、订单号和状态查售后与传输记录',async({page,browser})=>{
  const root=await mkdtemp(join(tmpdir(),'study-delivery-'))
  await seed(root)
  const app=await createApp({root,password:'local-test',web:true})
  try{
    const url=await app.listen({host:'127.0.0.1',port:0})
    await page.goto(url)
    await page.getByPlaceholder('本次启动的登录口令').fill('local-test')
    const click=(name:string)=>page.getByRole('button',{name,exact:true}).click({timeout:4000})
    await click('进入工作台')
    await click('订单管理')
    const search=page.getByPlaceholder('订单号或商品名称')
    await search.fill('Java')
    await page.getByLabel('订单状态').selectOption('refunded')
    await expect(page.locator('summary')).toHaveCount(1)
    await page.locator('summary').click()
    await expect(page.getByText('退款到账',{exact:false})).toBeVisible()
    await expect(page.getByText('¥19.90')).toBeVisible()
    await click('清空筛选')
    await search.fill('101')
    await expect(page.locator('summary')).toHaveCount(1)
    await page.locator('summary').click()
    await expect(page.getByText('传输完成',{exact:false})).toBeVisible()
    await page.setViewportSize({width:360,height:780})
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
    await click('返回资料')
    await expect(page.getByText('资料管理')).toBeVisible()
    await page.getByRole('button',{name:/Java 面试题集/}).click()
    await page.getByText('授权电脑下载',{exact:true}).click({timeout:4000})
    const device=await browser.newPage()
    await device.goto(url+'/?pickup')
    const qr=await device.getByAltText('下载二维码').screenshot()
    await page.getByLabel('扫描二维码图片').setInputFiles({name:'qr.png',mimeType:'image/png',buffer:qr})
    await page.getByLabel('四位校验码').fill(await device.locator('.digits').innerText())
    await click('确认授权')
    const take=device.getByRole('button',{name:'下载原件'})
    await expect(take).toBeVisible()
    const session=await device.locator('body').evaluate(()=>performance.getEntriesByType('resource')
      .map(e=>e.name).find(name=>/\/sessions\/[a-f0-9]{32}$/.test(name)))
    expect(session).toBeTruthy()
    const other=await browser.newPage()
    await other.goto(url+'/?pickup')
    await expect(other.getByAltText('下载二维码')).toBeVisible()
    expect((await other.request.post(session+'/file')).status()).toBe(403)
    const pending=device.waitForEvent('download')
    await take.click()
    const file=await pending
    const original=await page.request.get(url+'/owner/a/file')
    expect(original.ok()).toBe(true)
    expect(await readFile(await file.path())).toEqual(await original.body())
    expect((await device.request.post(session+'/file')).status()).toBe(403)
    await other.close()
    await device.close()
  }finally{
    await app.close()
    await rm(root,{recursive:true,force:true})
  }
})

test('公网根路径只展示独立取件页，隔离后台和未发布资料',async({page})=>{
  const root=await mkdtemp(join(tmpdir(),'study-public-'))
  const origin='https://shop.example.com'
  const password='local-test'
  const approvals:Release['approvals']=[]
  const release:Release={
    origin,appid:'wx1111111111111111',mode:'1',sales:false,approvals,
    exchange:async code=>({buyer:code,sessionKey:'test'}),
    gateway:{
      goodsId:()=> 'test-goods',
      sign:async()=>({signData:'test'}),
      lookup:async order=>({kind:'paid',id:'test-event',orderId:order.id,transaction:'test-transaction',
        product:order.product,buyer:order.buyer,price:order.price,platform:order.platform})
    }
  }
  const app=await createApp({root,password,web:true,release})
  try{
    const local=await app.listen({host:'127.0.0.1',port:0})
    expect((await page.request.post(local+'/login',{data:{password}})).ok()).toBe(true)
    const data={title:'本机草稿',kind:'project',version:'1.0',priceFen:990,tags:[],approved:true,
      audience:'学习者',license:'个人学习',description:'说明',contents:'示例文本',environment:'解压软件',preview:'公开样例',contact:'店主'}
    const draft=await page.request.post(local+'/owner/drafts',{data})
    const versionId=(await draft.json()).id
    const item=local+'/owner/'+versionId
    const bytes=Buffer.from(zipSync({'sample.txt':Buffer.from('test')}))
    const upload=await page.request.put(item+'/file?name=demo.zip',{data:bytes,headers:{'content-type':'application/octet-stream'}})
    expect(upload.ok()).toBe(true)
    expect((await page.request.post(item+'/preview')).ok()).toBe(true)
    expect(await (await page.request.get(local+'/catalog')).json()).toMatchObject([{title:data.title}])

    const assets:string[]=[]
    await page.route('**/*',async route=>{
      const request=route.request(),url=new URL(request.url())
      if(url.origin!==origin)return route.abort()
      const headers={...await request.allHeaders(),host:url.host,'x-forwarded-proto':'https',origin}
      const res=await app.inject({url:url.pathname+url.search,method:request.method() as 'GET'|'POST',headers})
      if(url.pathname.startsWith('/assets/')&&res.statusCode===200)assets.push(url.pathname)
      await route.fulfill({status:res.statusCode,body:res.rawPayload,
        headers:Object.fromEntries(Object.entries(res.headers).map(([k,v])=>[k,String(v)]))})
    })
    await page.goto(origin+'/')
    await expect(page.getByAltText('下载二维码')).toBeVisible()
    await expect(page.locator('body')).not.toContainText(/进入工作台|店主后台|本机测试|本机草稿/)
    expect(assets.some(path=>path.endsWith('.js'))).toBe(true)
    expect(assets.some(path=>path.endsWith('.css'))).toBe(true)
    expect(await page.context().cookies(origin+'/sessions')).toMatchObject([
      {name:'pickup',httpOnly:true,secure:true,sameSite:'Strict',path:'/sessions'}
    ])
    expect(await page.evaluate(async()=> (await fetch('/owner/items')).status)).toBe(403)
    expect(await page.evaluate(async()=> (await fetch('/catalog')).json())).toEqual([])
    expect((await page.request.get(local+'/owner/items')).ok()).toBe(true)
    approvals.push({versionId,kind:'project',priceFen:990,platforms:[],reference:'display-only'})
    const owner=await page.context().newPage()
    owner.on('dialog',dialog=>dialog.accept())
    await owner.goto(local)
    await owner.getByRole('button',{name:/本机草稿/}).click({timeout:5000})
    await owner.getByRole('button',{name:'发布到小程序'}).click({timeout:4000})
    await expect(owner.getByText('小程序已展示',{exact:true}).first()).toBeVisible()
    await expect.poll(()=>page.evaluate(async()=> (await fetch('/catalog')).json())).toMatchObject([{versionId,purchasable:false}])
    await owner.close()
    await expect(page.locator('summary')).toHaveCount(0)
    const pixels=await page.getByAltText('下载二维码').evaluate((img:HTMLImageElement)=>{
      const canvas=document.createElement('canvas')
      canvas.width=canvas.height=210
      const ctx=canvas.getContext('2d')!
      ctx.drawImage(img,0,0,210,210)
      return Array.from(ctx.getImageData(0,0,210,210).data)
    })
    const qr=jsQR(new Uint8ClampedArray(pixels),210,210)
    expect(qr?.data).toMatch(/^zhizhan:[0-9a-f]{32}$/)
    const session=qr!.data.slice('zhizhan:'.length)
    const code=await page.locator('.digits').innerText()
    approvals[0].platforms.push('android')
    release.sales=true
    const headers={host:'shop.example.com','x-forwarded-proto':'https',origin}
    const [itemInfo]=(await app.inject({url:'/catalog?platform=android',headers})).json()
    expect(itemInfo.purchasable).toBe(true)
    const token=(await app.inject({method:'POST',url:'/wechat/login',headers,payload:{code:'buyer'}})).json().token
    const post=(url:string,payload:object)=>app.inject({url,method:'POST',headers:{...headers,authorization:'Bearer '+token},payload})
    const order=(await post('/me/orders',{product:itemInfo.id,versionId,price:990,platform:'android'})).json().id
    expect((await post('/me/orders/'+order+'/sync',{})).statusCode).toBe(200)
    expect((await post('/me/downloads/'+session+'/confirm',{order,code})).statusCode).toBe(200)
    const take=page.getByRole('button',{name:'下载原件'})
    await expect(take).toBeVisible()
    const download=page.waitForEvent('download')
    await take.click()
    const result=await download
    expect(result.suggestedFilename()).toBe('demo.zip')
    expect(await readFile(await result.path())).toEqual(bytes)
    expect(await page.evaluate(async id=>(await fetch('/sessions/'+id+'/file',{method:'POST'})).status,session)).toBe(403)
  }finally{
    await page.unrouteAll({behavior:'wait'})
    await app.close()
    await rm(root,{recursive:true,force:true})
  }
})
