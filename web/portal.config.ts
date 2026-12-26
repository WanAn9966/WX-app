import {defineConfig} from 'vite'
import {resolve} from 'node:path'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins:[vue()],
  build:{
    emptyOutDir:false,
    rollupOptions:{
      input:resolve('web/portal.html'),
      output:{entryFileNames:'assets/pickup-[hash].js',assetFileNames:'assets/pickup-[hash][extname]'}
    }
  }
})
