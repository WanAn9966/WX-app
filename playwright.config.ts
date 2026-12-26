import {defineConfig} from 'playwright/test'

export default defineConfig({
  testDir:'tests',testMatch:'delivery.spec.ts',timeout:60000,
  use:{channel:'chrome',reducedMotion:'reduce'}
})
