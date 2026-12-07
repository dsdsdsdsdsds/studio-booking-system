import type { AvailabilitySettings } from './types'

/** Defaults from the Pflichtenheft, section 5, and later decisions (docs/offene-fragen.md). */
export const DEFAULT_SETTINGS: AvailabilitySettings = {
  availabilityMode: 'calendars',
  // Decision of 2026-12-07, deviating from the Pflichtenheft: requests do not hold slots.
  pendingRequestsBlock: false,
  minLeadMinutes: 24 * 60,
  horizonDays: 6 * 7,
  slotGridMinutes: 30,
  travelBufferMinutes: 120,
  feedMaxAgeMinutes: 60,
}

export const DEFAULT_TIMEZONE = 'Europe/Zurich'
