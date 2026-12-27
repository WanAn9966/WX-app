import {test,expect} from 'playwright/test'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createApp} from '../api/src/app'
import {seed} from './order-sample'

test('键盘查单能核对原件，识别失败后可手动授权，旧窗口失效后可重新取件',async({page,context})=>{
  const root=await mkdtemp(join(tmpdir(),'study-pickup-'))
  await seed(root)
  const app=await createApp({root,password:'local-test',web:true})
  try{
    const url=await app.listen({host:'127.0.0.1',port:0})
    await page.request.post(url+'/login',{data:{password:'local-test'}})
    await page.setViewportSize({width:360,height:780})
    await page.goto(url)
    await page.getByRole('button',{name:'订单管理'}).press('Enter')
    await expect(page.getByRole('heading',{name:'订单管理'})).toBeFocused()
    await expect.soft(page.locator('summary').filter({hasText:'DEMO-103'})).toContainText('暂不可下载',{timeout:1200})
    const order=page.locator('summary').filter({hasText:'DEMO-101'})
    await order.press('Enter')
    await expect(page.locator('details[open]').getByText('Java 面试题集.zip')).toBeVisible()
    await page.getByRole('button',{name:'返回资料'}).click()
    await page.getByRole('button',{name:/Java 面试题集/}).click()
    await page.getByText('授权电脑下载',{exact:true}).press('Enter')
    await page.getByLabel('扫描二维码图片').setInputFiles({name:'invalid.png',mimeType:'image/png',buffer:Buffer.from('invalid')})
    await expect(page.getByRole('alert')).toContainText('请求编号')
    const device=await context.newPage()
    await device.setViewportSize({width:320,height:700})
    await device.goto(url+'/?pickup')
    await device.locator('summary').press('Enter')
    await page.getByLabel('请求编号').fill(await device.locator('.request').innerText())
    const pin=page.getByLabel('四位校验码')
    await pin.fill(await device.locator('.digits').innerText())
    await pin.press('Enter')
    const take=device.getByRole('button',{name:'下载原件'})
    await expect(take).toBeVisible()
    expect(await device.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
    await device.request.post(url+'/sessions')
    await expect(device.getByRole('alert')).toContainText('过期')
    await expect(take).toHaveCount(0)
    await device.getByRole('button',{name:'刷新二维码'}).press('Enter')
    await expect(device.getByAltText('下载二维码')).toBeVisible()
    await expect(device.getByRole('timer')).toContainText('秒')
    let release!:()=>void
    const hold=new Promise<void>(resolve=>{ release=resolve })
    await device.route('**/sessions/*/cancel',async route=>{
      await hold
      await route.continue()
    })
    await device.getByRole('button',{name:'取消取件'}).click()
    await expect.soft(device.getByRole('status')).toHaveText('正在取消取件',{timeout:1200})
    await expect.soft(device.getByRole('button',{name:'刷新二维码'})).toHaveCount(0,{timeout:1200})
    release()
    await expect(device.getByRole('status')).toHaveText('本次取件已取消')
    await device.close()
  }finally{
    await app.close()
    await rm(root,{recursive:true,force:true})
  }
})
