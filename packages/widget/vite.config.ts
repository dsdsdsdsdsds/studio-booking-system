import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vitest/config'

// Library build of the Vue component; `pnpm dev` serves a preview page (index.html).
// A Web Component build (defineCustomElement) for third-party pages follows later (K9).
export default defineConfig({
  plugins: [vue()],
  // The preview page is also served through ddev's router (https://<project>.ddev.site).
  server: { allowedHosts: ['.ddev.site'] },
  test: { environment: 'happy-dom' },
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
