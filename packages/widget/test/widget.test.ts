import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import BookingWidget from '../src/BookingWidget.vue'
import type { BookingApi, PublicConfig, RequestInput, Slot, SubmitResult } from '../src/api'

const config: PublicConfig = {
  timezone: 'Europe/Zurich',
  locations: [
    { slug: 'zug', name: 'Zug' },
    { slug: 'zuerich', name: 'Zürich' },
  ],
  offers: [
    {
      slug: 'assessment',
      name: 'Assessment',
      durationMinutes: 90,
      priceRappen: 18_000,
      currency: 'CHF',
    },
    {
      slug: 'einzelstunde',
      name: 'Einzelstunde',
      durationMinutes: 60,
      priceRappen: 14_000,
      currency: 'CHF',
    },
  ],
  answerWithinHours: 24,
  requestsHoldSlot: false,
}

const slot = (localStart: string, location: string, area: string | null = null): Slot => ({
  start: `${localStart}:00+01:00`,
  end: `${localStart}:00+01:00`,
  localStart,
  location,
  area,
})

const slots: Slot[] = [
  slot('2026-12-09T09:00', 'zug', '5 Gehminuten vom Bahnhof Zug'),
  slot('2026-12-09T14:00', 'zuerich'),
  ...[10, 11, 12, 13, 14, 15].map((day) => slot(`2026-12-${day}T10:00`, 'zug')),
]

const receipt = {
  reference: 'A-7K3M9Q',
  start: '2026-12-09T08:00:00.000Z',
  end: '2026-12-09T09:00:00.000Z',
  localStart: '2026-12-09T09:00',
  location: { slug: 'zug', name: 'Zug' },
  offer: config.offers[1]!,
  answerBy: '2026-12-08T07:00:00.000Z',
}

function setup(
  overrides: Partial<BookingApi> = {},
  results: SubmitResult[] = [{ ok: true, receipt }],
) {
  const sent: RequestInput[] = []
  const queries: { locations: string[]; offer: string }[] = []
  const api: BookingApi = {
    getConfig: async () => config,
    getSlots: async (query) => {
      queries.push(query)
      return slots
    },
    submitRequest: async (input) => {
      sent.push(input)
      return results.shift() ?? { ok: true, receipt }
    },
    ...overrides,
  }
  const wrapper = mount(BookingWidget, {
    props: {
      apiBaseUrl: 'https://api.example.test',
      privacyUrl: 'https://example.test/datenschutz',
      termsUrl: 'https://example.test/agb',
      api,
    },
    attachTo: document.body,
  })
  return { wrapper, sent, queries }
}

type Wrapper = ReturnType<typeof setup>['wrapper']

async function toTimes(wrapper: Wrapper, offer = 'einzelstunde') {
  await flushPromises()
  await wrapper.find(`input[type="radio"][value="${offer}"]`).setValue(true)
  await wrapper.find('button.bw-button').trigger('click')
  await flushPromises()
}

async function toContact(wrapper: Wrapper) {
  await toTimes(wrapper)
  await wrapper.find('button.bw-slot').trigger('click')
  await flushPromises()
}

async function fillContact(wrapper: Wrapper) {
  await wrapper.find('#bw-name').setValue(' Anna Muster ')
  await wrapper.find('#bw-email').setValue('anna@example.test')
  await wrapper.find('#bw-phone').setValue('079 000 00 00')
  await wrapper.find('#bw-consent').setValue(true)
}

describe('BookingWidget', () => {
  it('shows offers with duration and price and all locations preselected', async () => {
    const { wrapper } = setup()
    expect(wrapper.text()).toContain('Termine werden geladen')
    await flushPromises()
    const text = wrapper.text()
    expect(text).toContain('Schritt 1 von 3')
    expect(text).toContain('Assessment')
    expect(text).toContain('90 Min. · CHF 180.–')
    expect(text).toContain('60 Min. · CHF 140.–')
    const boxes = wrapper.findAll<HTMLInputElement>('input[type="checkbox"]')
    expect(boxes.map((b) => [b.element.value, b.element.checked])).toEqual([
      ['zug', true],
      ['zuerich', true],
    ])
  })

  it('needs an offer and at least one location', async () => {
    const { wrapper, queries } = setup()
    await flushPromises()
    await wrapper.find('button.bw-button').trigger('click')
    expect(wrapper.find('[role="alert"]').text()).toBe('Bitte wähle ein Angebot.')

    await wrapper.find('input[value="einzelstunde"]').setValue(true)
    for (const box of wrapper.findAll('input[type="checkbox"]')) await box.setValue(false)
    await wrapper.find('button.bw-button').trigger('click')
    expect(wrapper.find('[role="alert"]').text()).toBe('Bitte wähle mindestens einen Standort.')
    expect(queries).toEqual([])
  })

  it('lists the free times by day, next first, grouped by place', async () => {
    const { wrapper, queries } = setup()
    await toTimes(wrapper)
    expect(queries).toEqual([{ locations: ['zug', 'zuerich'], offer: 'einzelstunde' }])
    expect(wrapper.text()).toContain('Schritt 2 von 3')
    expect(wrapper.findAll('.bw-day-title').map((h) => h.text())).toEqual([
      'Mittwoch, 9. Dezember',
      'Donnerstag, 10. Dezember',
      'Freitag, 11. Dezember',
    ])
    // The approximate location is named, never an address (K8).
    const firstDay = wrapper.find('.bw-day')
    expect(firstDay.findAll('.bw-place-title').map((h) => h.text())).toEqual([
      'Zug – 5 Gehminuten vom Bahnhof Zug',
      'Zürich',
    ])
    const first = firstDay.findAll('button.bw-slot')
    expect(first.map((b) => b.text())).toEqual(['09:00', '14:00'])
    expect(first[0]!.attributes('aria-label')).toBe(
      'Mittwoch, 9. Dezember, 09:00 Uhr, Zug – 5 Gehminuten vom Bahnhof Zug',
    )
    expect(first[1]!.attributes('aria-label')).toBe('Mittwoch, 9. Dezember, 14:00 Uhr, Zürich')

    // Later days on demand, without scrolling inside the widget.
    await wrapper.find('button.bw-secondary').trigger('click')
    expect(wrapper.findAll('.bw-day-title')).toHaveLength(6)
    await wrapper.find('button.bw-secondary').trigger('click')
    expect(wrapper.findAll('.bw-day-title')).toHaveLength(7)
    expect(wrapper.find('button.bw-secondary').exists()).toBe(false)
  })

  it('puts the locations in their configured order within a day', async () => {
    const { wrapper } = setup({
      getSlots: async () => [
        slot('2026-12-09T08:00', 'zuerich'),
        slot('2026-12-09T09:00', 'zug'),
        slot('2026-12-09T10:00', 'zuerich'),
      ],
    })
    await toTimes(wrapper)
    expect(wrapper.findAll('.bw-place-title').map((h) => h.text())).toEqual(['Zug', 'Zürich'])
    expect(wrapper.findAll('button.bw-slot').map((b) => b.text())).toEqual([
      '09:00',
      '08:00',
      '10:00',
    ])
  })

  it('asks only for the chosen location', async () => {
    const { wrapper, queries } = setup()
    await flushPromises()
    await wrapper.find('input[type="checkbox"][value="zuerich"]').setValue(false)
    await toTimes(wrapper)
    expect(queries[0]?.locations).toEqual(['zug'])
    // Only the approximate location is left as a heading where there is one.
    expect(wrapper.findAll('.bw-place-title').map((h) => h.text())).toEqual([
      'Zug – 5 Gehminuten vom Bahnhof Zug',
    ])
  })

  it('says so if there are no free times or they cannot be loaded', async () => {
    const none = setup({ getSlots: async () => [] })
    await toTimes(none.wrapper)
    expect(none.wrapper.text()).toContain('Im Moment sind keine freien Zeiten verfügbar')

    let attempts = 0
    const failing = setup({
      getSlots: async () => {
        if (attempts++ === 0) throw new Error('offline')
        return slots
      },
    })
    await toTimes(failing.wrapper)
    expect(failing.wrapper.text()).toContain('konnten nicht geladen werden')
    await failing.wrapper.find('button.bw-link').trigger('click')
    await flushPromises()
    expect(failing.wrapper.findAll('button.bw-slot').length).toBeGreaterThan(0)
  })

  it('shows the summary, the request hint and the consent with links', async () => {
    const { wrapper } = setup()
    await toContact(wrapper)
    const text = wrapper.text().replace(/\s+/g, ' ')
    expect(text).toContain('Schritt 3 von 3')
    expect(text).toContain('Einzelstunde (60 Min., CHF 140.–)')
    expect(text).toContain('Mittwoch, 9. Dezember, 09:00 Uhr')
    expect(text).toContain('Zug – 5 Gehminuten vom Bahnhof Zug')
    expect(text).toContain('Das ist eine Anfrage, noch keine Buchung.')
    expect(text).toContain('innert 24 Stunden')
    expect(text).toContain('Die Zeit ist erst mit der Bestätigung reserviert.')
    expect(wrapper.findAll('a').map((a) => a.attributes('href'))).toEqual([
      'https://example.test/datenschutz',
      'https://example.test/agb',
    ])
  })

  it('does not send incomplete data and marks the fields', async () => {
    const { wrapper, sent } = setup()
    await toContact(wrapper)
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(sent).toEqual([])
    expect(wrapper.find('#bw-name-error').text()).toBe('Bitte gib deinen Namen an.')
    expect(wrapper.find('#bw-email').attributes('aria-invalid')).toBe('true')
    expect(wrapper.find('#bw-consent-error').text()).toBe(
      'Bitte stimme der Datenschutzerklärung zu.',
    )
    expect(document.activeElement?.id).toBe('bw-name')
  })

  it('sends the request and shows reference and answer deadline', async () => {
    const { wrapper, sent } = setup()
    await toContact(wrapper)
    await fillContact(wrapper)
    await wrapper.find('#bw-message').setValue('Rückenprobleme')
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(sent).toEqual([
      {
        location: 'zug',
        offer: 'einzelstunde',
        start: '2026-12-09T09:00:00+01:00',
        name: 'Anna Muster',
        email: 'anna@example.test',
        phone: '079 000 00 00',
        message: 'Rückenprobleme',
        website: '',
      },
    ])
    const text = wrapper.text().replace(/\s+/g, ' ')
    expect(text).toContain('Danke, deine Anfrage ist eingegangen')
    expect(text).toContain('Das ist noch keine Bestätigung.')
    expect(text).toContain('bis Dienstag, 8. Dezember, 08:00 Uhr')
    expect(text).toContain('A-7K3M9Q')
    expect(wrapper.find('form').exists()).toBe(false)
    expect(wrapper.emitted('submitted')?.[0]).toEqual([receipt])
  })

  it('goes back to the times if the slot was taken in the meantime', async () => {
    const { wrapper, queries } = setup({}, [{ ok: false, reason: 'slot_unavailable', field: null }])
    await toContact(wrapper)
    await fillContact(wrapper)
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(wrapper.text()).toContain('Schritt 2 von 3')
    expect(wrapper.find('[role="alert"]').text()).toBe(
      'Diese Zeit ist leider nicht mehr frei. Bitte wähle eine andere.',
    )
    expect(queries).toHaveLength(2)
    // The contact data is kept for the next attempt.
    await wrapper.find('button.bw-slot').trigger('click')
    await flushPromises()
    expect(wrapper.find<HTMLInputElement>('#bw-email').element.value).toBe('anna@example.test')
  })

  it('shows what the server rejects and lets the customer try again', async () => {
    const { wrapper, sent } = setup({}, [
      { ok: false, reason: 'invalid', field: 'phone' },
      { ok: false, reason: 'rate_limited', field: null },
      { ok: false, reason: 'failed', field: null },
    ])
    await toContact(wrapper)
    await fillContact(wrapper)
    const submit = async () => {
      await wrapper.find('form').trigger('submit')
      await flushPromises()
    }
    await submit()
    expect(wrapper.find('#bw-phone-error').text()).toBe('Bitte prüfe diese Angabe.')
    await submit()
    expect(wrapper.find('[role="alert"]').text()).toContain('Zu viele Versuche')
    await submit()
    expect(wrapper.find('[role="alert"]').text()).toContain('nicht geklappt')
    await submit()
    expect(sent).toHaveLength(4)
    expect(wrapper.text()).toContain('Danke, deine Anfrage ist eingegangen')
  })

  it('hides the honeypot from people and passes on what a bot fills in', async () => {
    const { wrapper, sent } = setup({}, [{ ok: true, receipt: null }])
    await toContact(wrapper)
    const trap = wrapper.find('#bw-website')
    expect(trap.attributes('tabindex')).toBe('-1')
    expect(wrapper.find('.bw-hp').attributes('aria-hidden')).toBe('true')
    await fillContact(wrapper)
    await trap.setValue('https://spam.example.test')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(sent[0]?.website).toBe('https://spam.example.test')
    expect(wrapper.text()).toContain('Danke, deine Anfrage ist eingegangen')
    expect(wrapper.emitted('submitted')).toBeUndefined()
  })

  it('says so if the API cannot be reached', async () => {
    const { wrapper } = setup({
      getConfig: async () => {
        throw new Error('offline')
      },
    })
    await flushPromises()
    expect(wrapper.find('[role="alert"]').text()).toContain('im Moment nicht erreichbar')
  })
})
