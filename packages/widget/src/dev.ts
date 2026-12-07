// Development preview (`pnpm --filter @studio-booking/widget dev`), not part of the library.
import { createApp, h } from 'vue'
import BookingWidget from './BookingWidget.vue'

createApp({
  render: () =>
    h(BookingWidget, {
      apiBaseUrl: import.meta.env.VITE_API_URL ?? 'http://localhost:3000',
      // `?lang=de` switches the preview to German.
      locale: new URLSearchParams(location.search).get('lang') ?? 'en',
      privacyUrl: 'https://example.org/datenschutz',
      termsUrl: 'https://example.org/agb',
    }),
}).mount('#app')
