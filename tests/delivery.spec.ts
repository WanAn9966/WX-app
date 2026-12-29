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

test('店主登录后刷新和重启均可继续使用，主动退出后需重新登录',async({browser})=>{
  const root=await mkdtemp(join(tmpdir(),'study-owner-session-'))
  const firstBrowser=await browser.newContext({viewport:{width:360,height:760},hasTouch:true})
  let restartedBrowser:Awaited<ReturnType<typeof browser.newContext>>|undefined
  let app:Awaited<ReturnType<typeof createApp>>|undefined
  try{
    const config={root,password:'local-test',web:true}
    app=await createApp(config)
    const url=await app.listen({host:'127.0.0.1',port:0})
    const page=await firstBrowser.newPage()
    await page.goto(url)
    await page.getByLabel('店主口令').fill(config.password)
    await page.getByRole('button',{name:'进入工作台'}).tap()
    await expect(page.getByRole('heading',{name:'资料管理'})).toBeVisible()
    await page.reload()
    await expect(page.getByRole('heading',{name:'资料管理'})).toBeVisible()
    const saved=await firstBrowser.storageState()
    const cookie=saved.cookies.find(item=>item.name==='store')!
    expect(cookie.expires-Date.now()/1000).toBeGreaterThan(29*24*3600)
    expect(cookie.httpOnly).toBe(true)
    expect(cookie.sameSite).toBe('Strict')

    await app.close()
    app=undefined
    app=await createApp(config)
    await app.listen({host:'127.0.0.1',port:Number(new URL(url).port)})
    restartedBrowser=await browser.newContext({storageState:saved})
    const restored=await restartedBrowser.newPage()
    await restored.goto(url)
    await expect(restored.getByRole('heading',{name:'资料管理'})).toBeVisible()
    await restored.getByRole('button',{name:'退出',exact:true}).press('Enter')
    await expect(restored.getByLabel('店主口令')).toBeVisible()
    expect((await firstBrowser.request.get(url+'/owner/items')).status()).toBe(403)
  }finally{
    await restartedBrowser?.close()
    await firstBrowser.close()
    await app?.close()
    await rm(root,{recursive:true,force:true})
  }
})

test.describe('店主编辑保护',()=>{
  test.use({hasTouch:true,viewport:{width:360,height:780}})
  let root:string,app:Awaited<ReturnType<typeof createApp>>
  test.beforeEach(async({page})=>{
    root=await mkdtemp(join(tmpdir(),'study-draft-'))
    app=await createApp({root,password:'local-test',web:true})
    const url=await app.listen({host:'127.0.0.1',port:0})
    await page.request.post(url+'/login',{data:{password:'local-test'}})
    await page.goto(url)
    await page.getByRole('button',{name:'新建商品'}).tap()
  })
  test.afterEach(async()=>{
    await app.close()
    await rm(root,{recursive:true,force:true})
  })

  test('取消离开保留原件，保存后返回不再询问',async({page})=>{
    const prompts:string[]=[]
    page.on('dialog',async dialog=>{prompts.push(dialog.type());await dialog.dismiss()})
    const back=page.getByRole('button',{name:'资料管理',exact:true})
    await page.getByLabel('选择原件').setInputFiles({name:'keep.zip',mimeType:'application/zip',
      buffer:Buffer.from(zipSync({'demo.txt':Buffer.from('demo')}))})
    await back.tap()
    expect(prompts).toEqual(['confirm'])
    await page.getByLabel('商品标题').fill('保留编辑')
    await page.getByRole('button',{name:'退出'}).tap()
    await Promise.all([page.waitForEvent('dialog',{timeout:3000}),page.evaluate(()=>location.reload())])
    expect(prompts).toEqual(['confirm','confirm','beforeunload'])
    await expect(page.getByLabel('商品标题')).toHaveValue('保留编辑')
    await expect(page.getByLabel('选择原件')).toHaveValue(/keep\.zip$/)
    await page.getByPlaceholder('0.00').fill('9.90')
    await page.getByRole('button',{name:'保存草稿'}).tap()
    await expect(page.getByRole('status')).toContainText('草稿已保存')
    await back.tap()
    await expect(page.getByRole('button',{name:/保留编辑/})).toContainText('keep.zip')
    expect(prompts).toHaveLength(3)
  })

  test('保存与展示聚焦首个未填项，未完成展示仍可保存草稿',async({page})=>{
    const save=page.getByRole('button',{name:'保存草稿'})
    const show=page.getByRole('button',{name:'保存并在本机展示'})
    const title=page.getByLabel('商品标题'),price=page.getByPlaceholder('0.00')
    await save.tap()
    await expect(title).toBeFocused()
    await expect(title).toHaveAccessibleDescription(/标题/)
    await title.fill('移动端项目')
    await price.fill('0.001')
    await save.tap()
    await expect(price).toBeFocused()
    await expect(price).toHaveAccessibleDescription(/两位小数/)
    await price.fill('9.90')
    await show.tap()
    await expect(page.getByLabel('选择原件')).toBeFocused()
    await expect(page.getByLabel('选择原件')).toHaveAccessibleDescription(/原件/)
    await page.getByLabel('选择原件').setInputFiles({name:'demo.zip',mimeType:'application/zip',
      buffer:Buffer.from(zipSync({'demo.txt':Buffer.from('demo')}))})
    await show.tap()
    await expect(page.getByLabel('文字样例')).toBeFocused()
    await expect(page.getByLabel('文字样例')).toBeInViewport()
    await expect(page.getByLabel('文字样例')).toHaveAccessibleDescription(/样例/)
    await save.tap()
    await expect(page.getByRole('status')).toContainText('草稿已保存')
  })

  test('上传断线且列表也不可用时保留文件，恢复后仍写入同一草稿',async({page})=>{
    const url=new URL(page.url()).origin
    const title=page.getByLabel('商品标题')
    const file=page.getByLabel('选择原件')
    const save=page.getByRole('button',{name:'保存草稿'})
    await title.fill('断线上传')
    await page.getByPlaceholder('0.00').fill('9.90')
    const bytes=Buffer.from(zipSync({'demo.txt':Buffer.from('interrupted')}))
    await file.setInputFiles({name:'retry.zip',mimeType:'application/zip',buffer:bytes})
    await page.route('**/owner/items',route=>route.abort('internetdisconnected'))
    await page.route('**/owner/*/file?*',route=>route.abort('internetdisconnected'),{times:1})
    await save.tap()
    await expect(page.getByRole('status')).toContainText('已保留',{timeout:2500})
    await expect(file).toHaveAccessibleDescription(/草稿信息已保存/)
    await expect(page.getByText('原件待重传')).toBeVisible()
    await expect(file).toHaveValue(/retry\.zip$/)
    await expect(title).toHaveValue('断线上传')
    const [draft]=await (await page.request.get(url+'/owner/items')).json()
    expect(draft.file).toBeNull()
    await page.unroute('**/owner/items')
    await title.fill('恢复后修改')
    await save.tap()
    await expect(page.getByRole('status')).toContainText('草稿已保存')
    await expect(page.getByText('原件待重传')).toHaveCount(0)
    expect(await (await page.request.get(url+'/owner/items')).json()).toMatchObject([
      {id:draft.id,pending:false,meta:{title:'恢复后修改'},file:{filename:'retry.zip'}}
    ])
    expect(await (await page.request.get(url+'/owner/'+draft.id+'/file')).body()).toEqual(bytes)
  })

  test('新建响应丢失后修改并重试只生成一份草稿，再次新建使用独立编号',async({page})=>{
    const url=new URL(page.url()).origin
    const list=async()=> (await page.request.get(url+'/owner/items')).json()
    const title=page.getByLabel('商品标题')
    const save=page.getByRole('button',{name:'保存草稿'})
    await title.fill('请求已写入')
    await page.getByPlaceholder('0.00').fill('9.90')
    await page.getByLabel('选择原件').setInputFiles({name:'kept.zip',mimeType:'application/zip',
      buffer:Buffer.from(zipSync({'a.txt':Buffer.from('file')}))})
    await page.route('**/owner/drafts',async route=>{
      const res=await route.fetch()
      expect(res.status()).toBe(201)
      await route.abort('internetdisconnected')
    },{times:1})
    await save.tap()
    await expect(page.getByRole('status')).toContainText('网络')
    const [draft]=await list()
    await title.fill('网络恢复后修改')
    await save.tap()
    await expect(page.getByRole('status')).toContainText('草稿已保存')
    expect(await list()).toMatchObject([{id:draft.id,product:draft.product,meta:{title:'网络恢复后修改'},file:{filename:'kept.zip'}}])
    await page.getByRole('button',{name:'资料管理',exact:true}).tap()
    await page.getByRole('button',{name:'新建商品'}).tap()
    await title.fill('网络恢复后修改')
    await page.getByPlaceholder('0.00').fill('9.90')
    await save.tap()
    await expect(page.getByRole('status')).toContainText('草稿已保存')
    expect(await list()).toHaveLength(2)
  })

  test('保存请求断线时保留填写内容并提示核对结果',async({page})=>{
    await page.getByLabel('商品标题').fill('断线测试')
    await page.getByPlaceholder('0.00').fill('9.90')
    await page.route('**/owner/drafts',route=>route.abort('internetdisconnected'),{times:1})
    const save=page.getByRole('button',{name:'保存草稿'})
    await save.tap()
    await expect(page.getByRole('status')).toContainText(/网络.*核对/)
    await expect(page.getByLabel('商品标题')).toHaveValue('断线测试')
    await save.tap()
    await expect(page.getByRole('status')).toContainText('草稿已保存')
  })
})

test('工作台可用键盘恢复操作，长文件和授权在窄屏可读',async({page})=>{
  const root=await mkdtemp(join(tmpdir(),'study-workbench-'))
  const app=await createApp({root,password:'local-test',web:true})
  try{
    const url=await app.listen({host:'127.0.0.1',port:0})
    await page.goto(url)
    const password=page.getByLabel('店主口令')
    await password.fill('invalid')
    await page.getByRole('button',{name:'显示口令'}).click()
    await expect(password).toHaveAttribute('type','text')
    await password.press('Enter')
    const dismiss=page.getByRole('button',{name:'关闭通知'})
    await expect(dismiss).toBeVisible({timeout:3000})
    await dismiss.focus()
    await dismiss.press('Enter')
    await expect(password).toBeFocused()
    await expect(password).toHaveAttribute('type','password')
    await expect(password).toHaveCSS('outline-color','rgb(36, 86, 230)')
    await password.fill('local-test')
    await password.press('Enter')
    const create=page.getByRole('button',{name:'新建商品'})
    await expect(create.locator('svg')).toHaveCSS('color','rgb(255, 255, 255)')
    await expect(page.locator('.listing .titlebar p')).toHaveCSS('color','rgb(82, 99, 127)')
    await create.click()
    await page.getByLabel('商品标题').fill('实战项目 ' + 'SpringBoot'.repeat(6))
    await page.getByPlaceholder('0.00').fill('9.90')
    await page.getByLabel('使用环境').fill('JDK 17 · MySQL 8')
    await page.getByLabel('使用许可').fill('限个人学习，不得转售')
    const name='project-'.repeat(15)+'final.zip'
    await page.getByLabel('选择原件').setInputFiles({
      name,mimeType:'application/zip',buffer:Buffer.from(zipSync({'sample.txt':Buffer.from('test')}))
    })
    const preview=page.getByRole('region',{name:'买家视图预览'})
    await expect(page.locator('.upload')).toContainText('1 KB')
    await expect(preview.getByText('JDK 17 · MySQL 8',{exact:true})).toBeVisible()
    await expect(preview.getByText('限个人学习，不得转售',{exact:true})).toBeVisible()
    const checkWidth=async(width:number)=>{
      await page.setViewportSize({width,height:780})
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      if(width<=650)await expect(page.locator('input').first()).toHaveCSS('font-size','16px')
    }
    for(const width of [1280,851,850,761,760,651,650,360,320])await checkWidth(width)
    await page.getByRole('button',{name:'保存草稿'}).click()
    await expect(page.getByRole('status')).toContainText('草稿已保存在本机')
    await page.getByRole('button',{name:'资料管理',exact:true}).click()
    const row=page.getByRole('button',{name:/实战项目/})
    await expect(row).toContainText(name)
    await expect(row).toContainText('JDK 17 · MySQL 8')
    await expect(row).toContainText('限个人学习，不得转售')
    for(const width of [320,360,650,651,850,851,1280])await checkWidth(width)
    await page.getByRole('button',{name:'草稿',exact:true}).click()
    await expect(page.getByRole('button',{name:'草稿',exact:true})).toHaveAttribute('aria-pressed','true')
  }finally{
    await app.close()
    await rm(root,{recursive:true,force:true})
  }
})

test('店主按商品、订单号和状态查售后与传输记录',async({page,browser})=>{
  const root=await mkdtemp(join(tmpdir(),'study-delivery-'))
  await seed(root)
  const app=await createApp({root,password:'local-test',web:true})
  try{
    const url=await app.listen({host:'127.0.0.1',port:0})
    await page.goto(url)
    await page.getByLabel('店主口令').fill('local-test')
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
    await expect(page.getByRole('button',{name:'新建版本草稿'})).toBeVisible()
    await page.getByText('恢复相同内容的备份').click()
    await page.getByLabel('选择备份').setInputFiles({name:'renamed.zip',mimeType:'application/zip',buffer:Buffer.from('test')})
    const buyerPreview=page.getByRole('region',{name:'买家视图预览'})
    await buyerPreview.locator('summary').click()
    await expect(buyerPreview).toContainText('Java 面试题集.zip')
    await expect(buyerPreview).not.toContainText('renamed.zip')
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
    let requests=0
    device.on('request',request=>{if(request.url()===session+'/file')requests++})
    const pending=device.waitForEvent('download')
    await take.evaluate((button:HTMLButtonElement)=>{button.click();button.click()})
    const file=await pending
    const original=await page.request.get(url+'/owner/a/file')
    expect(original.ok()).toBe(true)
    expect(await readFile(await file.path())).toEqual(await original.body())
    expect(requests).toBe(1)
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
    await page.route('**/sessions/*',route=>route.fulfill({status:500,json:{message:'本机服务出现异常，请查看终端'}}),{times:1})
    await expect(page.getByRole('alert')).toContainText('请刷新二维码')
    await expect(page.locator('body')).not.toContainText('终端')
    await page.getByRole('button',{name:'刷新二维码'}).click()
    await expect(page.getByAltText('下载二维码')).toBeVisible()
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
    const price=owner.getByPlaceholder('0.00')
    const publish=owner.getByRole('button',{name:'发布到小程序'})
    await price.fill('18.80')
    await expect(publish).toBeDisabled()
    await expect(owner.getByText(/请先保存新售价/)).toBeVisible()
    expect(await page.evaluate(async()=> (await fetch('/catalog')).json())).toEqual([])
    await price.fill('9.90')
    await publish.click({timeout:4000})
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
    await expect(page.locator('.pickup')).toContainText('1 KB')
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

test('两个窗口编辑同一草稿，旧窗口不能把旧说明与新原件一起展示',async({page})=>{
  const root=await mkdtemp(join(tmpdir(),'study-edit-'))
  const password='local-test'
  const app=await createApp({root,password,web:true})
  const newer=await page.context().newPage()
  try{
    const url=await app.listen({host:'127.0.0.1',port:0})
    await page.request.post(url+'/login',{data:{password}})
    const data={title:'编辑测试',kind:'project',version:'1.0',priceFen:990,tags:[],approved:true,
      audience:'学习者',license:'个人学习',description:'旧原件说明',contents:'示例文本',environment:'解压软件',preview:'样例',contact:'店主'}
    const id=(await (await page.request.post(url+'/owner/drafts',{data})).json()).id
    const bytes=Buffer.from(zipSync({'sample.txt':Buffer.from('old')}))
    expect((await page.request.put(url+'/owner/'+id+'/file?name=old.zip',{data:bytes,headers:{'content-type':'application/octet-stream'}})).ok()).toBe(true)
    for(const tab of [page,newer]){
      await tab.goto(url)
      await tab.getByRole('button',{name:/编辑测试/}).click()
    }
    await newer.getByLabel('内容说明').fill('给新版配套的说明')
    await newer.getByLabel('选择原件').setInputFiles({name:'empty.zip',mimeType:'application/zip',buffer:Buffer.alloc(0)})
    await expect(newer.getByLabel('选择原件')).toHaveAccessibleDescription(/非空/)
    await expect(newer.getByRole('button',{name:'保存并在本机展示'})).toBeDisabled()
    await newer.getByRole('button',{name:'保存草稿'}).click()
    await expect(newer.getByRole('status')).toContainText('草稿已保存在本机')
    expect(await (await page.request.get(url+'/owner/items')).json()).toMatchObject([{pending:true,state:'draft',file:{filename:'old.zip'}}])
    await newer.reload()
    await newer.getByRole('button',{name:/编辑测试/}).click()
    await expect(newer.getByRole('button',{name:'保存并在本机展示'})).toBeDisabled()
    await newer.getByLabel('选择原件').setInputFiles({name:'new.zip',mimeType:'application/zip',
      buffer:Buffer.from(zipSync({'project.txt':Buffer.from('v2'.repeat(40000))},{level:0}))})
    await expect(newer.getByText(/请重新选择文件后保存/)).toHaveCount(0)
    await newer.getByRole('button',{name:'保存草稿'}).click()
    await expect(newer.getByRole('status')).toContainText('草稿已保存在本机')
    await page.getByLabel('商品标题').fill('旧窗口标题')
    page.on('dialog',dialog=>dialog.accept())
    let resume!:()=>void
    const loading=new Promise<void>(resolve=>{resume=resolve})
    await page.route('**/owner/items',async route=>{await loading;await route.continue()},{times:1})
    try{
      const edit=page.waitForResponse(url+'/owner/'+id+'/edit')
      await page.getByRole('button',{name:'保存并在本机展示'}).click()
      expect((await edit).status()).toBe(409)
      await expect(page.getByRole('button',{name:/编辑测试/})).toBeDisabled()
    }finally{resume()}
    await expect(page.getByRole('status')).toContainText('刷新')
    const records=await (await page.request.get(url+'/owner/items')).json()
    expect(records).toMatchObject([{state:'draft',meta:{title:data.title,description:'给新版配套的说明'},file:{filename:'new.zip'}}])
    expect(await (await page.request.get(url+'/catalog')).json()).toEqual([])
  }finally{
    await newer.close()
    await app.close()
    await rm(root,{recursive:true,force:true})
  }
})

for(const status of [409,503])test('上传返回 '+status+' 时其他窗口已保存，必须重新打开草稿才能再提交',async({page})=>{
  const root=await mkdtemp(join(tmpdir(),'study-slow-edit-'))
  const password='local-test'
  const app=await createApp({root,password,web:true,mirror:{
    async put(_dir,file){if(file.filename==='slow.zip')throw new Error('镜像暂时不可用')},
    async recover(){throw new Error('未预期的原件恢复')}
  }})
  try{
    const url=await app.listen({host:'127.0.0.1',port:0})
    await page.request.post(url+'/login',{data:{password}})
    await page.goto(url)
    await page.getByRole('button',{name:'新建商品'}).click()
    await page.getByLabel('商品标题').fill('较早的上传')
    await page.getByPlaceholder('0.00').fill('9.90')
    const file=(text:string)=>Buffer.from(zipSync({'data.txt':Buffer.from(text)}))
    await page.getByLabel('选择原件').setInputFiles({name:'slow.zip',mimeType:'application/zip',buffer:file('old')})
    await page.route('**/owner/*/file?*',async route=>{
      const failed=status===503?await route.fetch():undefined
      const [item]=await (await page.request.get(url+'/owner/items')).json()
      const path=url+'/owner/'+item.id
      const update=await page.request.post(path+'/edit',{data:{...item.meta,title:'另一窗口已保存',replacing:true}})
      expect(update.ok()).toBe(true)
      const upload=await page.request.put(path+'/file?name=latest.zip',{data:file('latest'),headers:{'content-type':'application/octet-stream'}})
      expect(upload.ok()).toBe(true)
      if(failed)await route.fulfill({response:failed})
      else await route.continue()
    },{times:1})
    const result=page.waitForResponse(r=>r.request().method()==='PUT')
    await page.getByRole('button',{name:'保存草稿'}).click()
    expect((await result).status()).toBe(status)
    await expect(page.getByRole('button',{name:'保存草稿'})).toHaveCount(0)
    await page.getByRole('button',{name:/另一窗口已保存/}).click()
    await expect(page.getByLabel('商品标题')).toHaveValue('另一窗口已保存')
    await expect(page.locator('.details')).toContainText('latest.zip')
    await expect(page.getByLabel('选择原件')).toHaveValue('')
  }finally{
    await page.unrouteAll({behavior:'wait'})
    await app.close()
    await rm(root,{recursive:true,force:true})
  }
})
