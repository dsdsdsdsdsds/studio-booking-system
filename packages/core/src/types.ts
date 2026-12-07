/** Instant as milliseconds since the Unix epoch (UTC). */
export type EpochMs = number

/** Half-open interval `[start, end)` of instants. */
export interface Interval {
  start: EpochMs
  end: EpochMs
}

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export type IsoWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7

/** Opening period in the wall-clock time of the location. `to` may be `24:00`. */
export interface OpeningHours {
  weekday: IsoWeekday
  /** `HH:MM` */
  from: string
  /** `HH:MM`, later than `from` */
  to: string
}

/**
 * Meaning of the events of a calendar feed:
 * `busy` = events are occupancies, `free` = events are release windows.
 */
export type FeedSemantics = 'busy' | 'free'

/** What a calendar read returned, including how fresh it is. */
export interface FeedSnapshot {
  /** `false` if the feed could not be read. */
  ok: boolean
  /** When the data was last fetched successfully; `null` if never. */
  fetchedAt: EpochMs | null
  events: Interval[]
}

export interface RoomInput {
  id: string
  /** Lower number wins. */
  priority: number
  semantics: FeedSemantics
  /** `null` = no calendar source configured; the room then counts as occupied. */
  feed: FeedSnapshot | null
}

export interface StudioInput {
  id: string
  /** Lower number wins. */
  priority: number
  openingHours: OpeningHours[]
  rooms: RoomInput[]
}

export interface LocationInput {
  id: string
  /** IANA time zone, e.g. `Europe/Zurich`. */
  timezone: string
  studios: StudioInput[]
  /** Own availability at this location (events = available windows). */
  availability: FeedSnapshot[]
}

/** An appointment that occupies the trainer: open request or confirmed booking. */
export interface Commitment {
  locationId: string
  start: EpochMs
  end: EpochMs
  kind: 'pending' | 'confirmed'
  /** Only for `pending`: once reached, the provisional hold no longer applies. */
  expiresAt?: EpochMs
}

/**
 * Where the trainer's own availability comes from:
 * `calendars` = only the windows of the «available» calendars,
 * `unless_blocked` = always, unless blocked (the «available» calendars are not consulted).
 */
export type AvailabilityMode = 'calendars' | 'unless_blocked'

export interface AvailabilitySettings {
  availabilityMode: AvailabilityMode
  /**
   * `true` = an open request holds its slot until it expires;
   * `false` = only confirmed appointments block, several requests for the same time are possible.
   */
  pendingRequestsBlock: boolean
  /** Earliest slot start = now + lead. */
  minLeadMinutes: number
  /** Latest slot start = now + horizon. */
  horizonDays: number
  /** Start times lie on this wall-clock grid (30 = full and half hour). */
  slotGridMinutes: number
  /** Travel time between appointments at different locations. */
  travelBufferMinutes: number
  /** A feed older than this counts as missing. */
  feedMaxAgeMinutes: number
}

export interface AvailabilityInput {
  now: EpochMs
  /** Slot starts are searched in `[range.start, range.end)`. */
  range: Interval
  durationMinutes: number
  settings: AvailabilitySettings
  /** Requested locations; output order of simultaneous slots follows this order. */
  locations: LocationInput[]
  /** Own «blocked» calendars; they apply to every location. */
  blocked: FeedSnapshot[]
  /** Open requests and confirmed appointments at ALL locations (also non-requested ones). */
  commitments: Commitment[]
}

export interface Slot {
  start: EpochMs
  end: EpochMs
  locationId: string
  /** Studio and room that would be used (highest priority among the free ones). */
  studioId: string
  roomId: string
}
