import {createApp} from 'vue'
import Products from './Products.vue'
import './style.css'

if(new URLSearchParams(location.search).has('pickup')){
  import('./Download.vue').then(({default:Download})=>createApp(Download).mount('#app'))
}else createApp(Products).mount('#app')
