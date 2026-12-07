import { HOUR } from '@studio-booking/core'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app'
import { manageUrl } from '../src/mail/delivery'
import { submitRequest } from '../src/requests/service'
import { NOW, tenantConfig, wed } from './fixtures'
import { LINK_SECRET, MAIL_SETTINGS, anna, requestDeps } from './requests.fixtures'

function buildApp(context: ReturnType<typeof requestDeps>, onMailQueued?: () => void) {
  return createApp({
    ...context.deps,
    tenantSlug: 'default',
    corsOrigins: ['https://example.test'],
    mail: MAIL_SETTINGS,
    linkSecret: LINK_SECRET,
    ...(onMailQueued ? { onMailQueued } : {}),
  })
}

async function setup() {
  const context = requestDeps()
  let kicks = 0
  const app = buildApp(context, () => kicks++)
  await submitRequest(context.deps, anna({ message: '<b>Hallo</b> & Grüsse' }))
  const path = new URL(manageUrl(context.requests.requests[0]!, context.mailDeps)).pathname
  const get = (suffix = '') => app.request(`${path}${suffix}`)
  const post = (fields: Record<string, string>, target = path) =>
    app.request(target, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields).toString(),
    })
  return { ...context, app, path, get, post, kicks: () => kicks }
}

describe('operator pages behind the signed link', () => {
  it('shows the request with customer data, but changes nothing on opening', async () => {
    const { get, requests } = await setup()
    for (const suffix of ['', '?do=confirm', '?do=decline']) {
      const response = await get(suffix)
      expect(response.status).toBe(200)
      const page = await response.text()
      for (const expected of [
        'Anfrage A-TEST1',
        'Anna Muster',
        'anna@example.test',
        'Mittwoch, 9. Dezember 2026, 10:00–11:00 Uhr',
        'Studio Mojo, Raum 1',
        'https://portal.example.test/mojo',
        'Bestätigen',
        'Ablehnen',
      ]) {
        expect(page).toContain(expected)
      }
    }
    // Link scanners and previews only ever GET: the request stays open.
    expect(requests.requests[0]?.status).toBe('requested')
  })

  it('escapes what the customer typed', async () => {
    const { get } = await setup()
    const page = await (await get()).text()
    expect(page).toContain('&lt;b&gt;Hallo&lt;/b&gt; &amp; Grüsse')
    expect(page).not.toContain('<b>Hallo</b>')
  })

  it('protects the page from caches, search engines, referrers and scripts', async () => {
    const { get } = await setup()
    const response = await get()
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
    expect(response.headers.get('x-robots-tag')).toContain('noindex')
    expect(response.headers.get('content-security-policy')).toContain("default-src 'none'")
    expect(response.headers.get('access-control-allow-origin')).toBeNull()
  })

  it('confirms on the button and then offers «paid»', async () => {
    const { get, post, path, requests, kicks } = await setup()
    const response = await post({ action: 'confirm' })
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe(`${path}?done=confirmed`)
    expect(requests.requests[0]?.status).toBe('confirmed')
    expect(requests.outbox.at(-1)?.kind).toBe('request_confirmed_customer')
    expect(kicks()).toBe(1)

    const page = await (await get('?done=confirmed')).text()
    expect(page).toContain('Die Anfrage ist bestätigt.')
    expect(page).toContain('Als bezahlt markieren')
    expect(page).not.toContain('value="confirm"')

    expect((await post({ action: 'paid' })).headers.get('location')).toBe(`${path}?done=paid`)
    expect(requests.requests[0]?.paymentStatus).toBe('paid')
    expect(await (await get()).text()).not.toContain('Als bezahlt markieren')
  })

  it('declines with a message to the customer', async () => {
    const { post, path, requests } = await setup()
    const response = await post({ action: 'decline', message: ' Leider ausgebucht. ' })
    expect(response.headers.get('location')).toBe(`${path}?done=declined`)
    expect(requests.requests[0]?.status).toBe('declined')
    expect(requests.events.at(-1)?.note).toBe('Leider ausgebucht.')
    expect(requests.outbox.at(-1)?.kind).toBe('request_declined_customer')
  })

  it('explains why a confirmation is not possible', async () => {
    const { deps, requests, mailDeps, post, get, app, path } = await setup()
    // A second request for the same time gets confirmed first.
    await submitRequest(deps, anna({ email: 'ben@example.test' }))
    const other = new URL(manageUrl(requests.requests[1]!, mailDeps)).pathname
    await post({ action: 'confirm' }, other)

    const response = await post({ action: 'confirm' })
    expect(response.headers.get('location')).toBe(`${path}?failed=conflict`)
    expect(requests.requests[0]?.status).toBe('requested')
    expect(await (await get('?failed=conflict')).text()).toContain(
      'Ein anderer bestätigter Termin überschneidet sich',
    )

    // Acting twice on the same request.
    expect((await post({ action: 'decline' }, other)).headers.get('location')).toBe(
      `${other}?failed=not_open`,
    )
    expect((await app.request(other)).status).toBe(200)
  })

  it('offers no actions once the answer deadline has passed', async () => {
    const { get, post, path, clock, requests } = await setup()
    clock.now = NOW + 24 * HOUR
    const page = await (await get()).text()
    expect(page).toContain('bereits vorbei')
    expect(page).not.toContain('value="confirm"')
    expect((await post({ action: 'confirm' })).headers.get('location')).toBe(
      `${path}?failed=expired`,
    )
    expect(requests.requests[0]?.status).toBe('requested')
  })

  it('ignores unknown actions', async () => {
    const { post, path, requests } = await setup()
    expect((await post({ action: 'delete' })).headers.get('location')).toBe(
      `${path}?failed=not_open`,
    )
    expect(requests.requests[0]?.status).toBe('requested')
  })

  it('answers 404 for forged, foreign and expired links without revealing anything', async () => {
    const { app, path, post, clock, requests } = await setup()
    const forged = `${path.slice(0, -1)}${path.endsWith('A') ? 'B' : 'A'}`
    const otherRequest = path.replace('request-1', 'request-2')
    for (const target of [forged, otherRequest, '/a/nonsense']) {
      const response = await app.request(target)
      expect(response.status).toBe(404)
      const page = await response.text()
      expect(page).toContain('ungültig oder abgelaufen')
      expect(page).not.toContain('Anna')
      expect((await post({ action: 'confirm' }, target)).status).toBe(404)
    }
    expect(requests.requests[0]?.status).toBe('requested')

    clock.now = wed(11) + 91 * 24 * HOUR
    expect((await app.request(path)).status).toBe(404)
  })

  it('shows the language the customer used', async () => {
    const { get } = await setup()
    const page = await (await get()).text()
    expect(page).toContain('Deutsch')
    expect(page).not.toContain('KI-Assistenten')
  })

  it('shows that a request was sent by an AI assistant', async () => {
    const context = requestDeps()
    const app = buildApp(context)
    await submitRequest(context.deps, anna({ submittedBy: 'assistant' }))
    const path = new URL(manageUrl(context.requests.requests[0]!, context.mailDeps)).pathname
    expect(await (await app.request(path)).text()).toContain(
      'einem KI-Assistenten im Auftrag des Kunden (eigene Angabe)',
    )
  })
})

describe('operator pages in English', () => {
  it('uses the language of the operator, English by default', async () => {
    const config = tenantConfig()
    config.operatorLocale = 'en'
    const context = requestDeps({ config })
    const app = buildApp(context)
    await submitRequest(context.deps, anna({ locale: 'en' }))
    const path = new URL(manageUrl(context.requests.requests[0]!, context.mailDeps)).pathname
    const page = await (await app.request(path)).text()
    for (const expected of [
      '<html lang="en">',
      'Request A-TEST1',
      'Open – waiting for your answer',
      'Private session (60 min)',
      'Wednesday, 9 December 2026, 10:00–11:00',
      'Book the studio',
      'Confirm',
      'Decline',
    ]) {
      expect(page).toContain(expected)
    }
    expect(page).not.toMatch(/Bestätigen|Ablehnen|Anfrage/)

    const response = await app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'action=confirm',
    })
    expect(response.status).toBe(303)
    const done = await (await app.request(`${path}?done=confirmed`)).text()
    expect(done).toContain('The request is confirmed.')
    expect(done).toContain('Mark as paid')
    expect(await (await app.request('/a/nonsense')).text()).toContain('This link is invalid')
  })
})
