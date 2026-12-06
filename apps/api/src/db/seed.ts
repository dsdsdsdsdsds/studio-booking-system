import type { OpeningHours } from '@studio-booking/core'
import { eq } from 'drizzle-orm'
import { createDb } from './client'
import { locations, offers, rooms, settings, studios, tenants } from './schema'

/*
 * Seed for the lean start: one tenant, Zug (Studio Mojo, PTminder, 2 rooms) and
 * Zürich (Studio xoxo, Kenko, 1 room), the two offers. Idempotent: does nothing if the
 * tenant already exists.
 *
 * PLACEHOLDERS to replace when setting up (see docs/offene-fragen.md): room names,
 * opening hours, addresses, area descriptions, hourly rates, calendar sources.
 */

const TENANT_SLUG = process.env.TENANT_SLUG ?? 'default'

// PLACEHOLDER: real opening hours are recorded per studio during set-up.
const placeholderOpeningHours: OpeningHours[] = ([1, 2, 3, 4, 5, 6, 7] as const).map((weekday) => ({
  weekday,
  from: '07:00',
  to: '21:00',
}))

async function main() {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set')
  const { db, close } = createDb(url)
  try {
    const existing = await db.select().from(tenants).where(eq(tenants.slug, TENANT_SLUG))
    if (existing.length > 0) {
      console.log(`Tenant "${TENANT_SLUG}" already exists, nothing to do.`)
      return
    }

    await db.transaction(async (tx) => {
      const [tenant] = await tx
        .insert(tenants)
        .values({ slug: TENANT_SLUG, name: 'Pilates Einzeltraining' })
        .returning()
      if (!tenant) throw new Error('Could not create tenant')
      const tenantId = tenant.id

      // Defaults from the Pflichtenheft, section 5 (column defaults).
      await tx.insert(settings).values({ tenantId })

      const [zug, zuerich] = await tx
        .insert(locations)
        .values([
          { tenantId, slug: 'zug', name: 'Zug', city: 'Zug', sortOrder: 1 },
          { tenantId, slug: 'zuerich', name: 'Zürich', city: 'Zürich', sortOrder: 2 },
        ])
        .returning()
      if (!zug || !zuerich) throw new Error('Could not create locations')

      const [mojo, xoxo] = await tx
        .insert(studios)
        .values([
          {
            tenantId,
            locationId: zug.id,
            name: 'Studio Mojo',
            bookingSystem: 'ptminder',
            openingHours: placeholderOpeningHours,
          },
          {
            tenantId,
            locationId: zuerich.id,
            name: 'Studio xoxo',
            bookingSystem: 'kenko',
            openingHours: placeholderOpeningHours,
          },
        ])
        .returning()
      if (!mojo || !xoxo) throw new Error('Could not create studios')

      await tx.insert(rooms).values([
        { tenantId, studioId: mojo.id, name: 'Raum 1 (Platzhalter)', priority: 1 },
        { tenantId, studioId: mojo.id, name: 'Raum 2 (Platzhalter)', priority: 2 },
        { tenantId, studioId: xoxo.id, name: 'Raum 1 (Platzhalter)', priority: 1 },
      ])

      await tx.insert(offers).values([
        {
          tenantId,
          slug: 'assessment',
          name: 'Assessment',
          durationMinutes: 90,
          priceRappen: 18_000,
        },
        {
          tenantId,
          slug: 'einzelstunde',
          name: 'Einzelstunde',
          durationMinutes: 60,
          priceRappen: 14_000,
        },
      ])
    })
    console.log(`Seeded tenant "${TENANT_SLUG}". Calendar sources are not seeded yet.`)
  } finally {
    await close()
  }
}

main().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
