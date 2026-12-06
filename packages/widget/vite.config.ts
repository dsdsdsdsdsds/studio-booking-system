import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

// Skeleton: library build of the Vue component. A Web Component build
// (defineCustomElement) for third-party pages follows later (K9).
export default defineConfig({
  plugins: [vue()],
  build: {
    lib: {
      entry: 'src/index.ts',
      formats: ['es'],
      fileName: 'booking-widget',
    },
    rollupOptions: {
      external: ['vue'],
    },
  },
})
