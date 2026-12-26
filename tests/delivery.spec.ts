import {test,expect} from 'playwright/test'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createApp} from '../api/src/app'
import {readFile} from 'node:fs/promises'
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
