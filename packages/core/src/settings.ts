import type { AvailabilitySettings } from './types'

/** Defaults from the Pflichtenheft, section 5. */
export const DEFAULT_SETTINGS: AvailabilitySettings = {
  availabilityMode: 'calendars',
  minLeadMinutes: 24 * 60,
  horizonDays: 6 * 7,
  slotGridMinutes: 30,
  travelBufferMinutes: 120,
  feedMaxAgeMinutes: 60,
}

export const DEFAULT_TIMEZONE = 'Europe/Zurich'
