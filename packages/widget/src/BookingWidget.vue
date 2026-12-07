<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { createApi } from './api'
import type { BookingApi, PublicConfig, Receipt, Slot } from './api'
import {
  formatDay,
  formatDeadline,
  formatPrice,
  formatSlot,
  formatTime,
  groupByDay,
} from './format'
import { MESSAGES, resolveLocale } from './messages'
import type { Messages } from './messages'
import { validateContact } from './validation'
import type { ContactErrors, ContactField } from './validation'

const props = defineProps<{
  /** Base URL of the booking API, e.g. `https://booking.example.ch`. */
  apiBaseUrl: string
  /** Language of the form (`en`, `de`; regional tags like `de-CH` work). Default: English. */
  locale?: string
  /** Link to the privacy policy (K6); overrides the one set by the operator. */
  privacyUrl?: string
  /** Link to the terms and cancellation conditions (K6); overrides the operator's. */
  termsUrl?: string
  /** For tests: replaces the API client. */
  api?: BookingApi
}>()

const emit = defineEmits<{
  /** A request was stored; the host page may react (e.g. tracking, scrolling). */
  submitted: [receipt: Receipt]
}>()

const DAYS_PER_PAGE = 3

const api = props.api ?? createApi(props.apiBaseUrl)

const locale = computed(() => resolveLocale(props.locale))
/** All wording of the form in the current language. */
const m = computed<Messages>(() => MESSAGES[locale.value])

const phase = ref<'loading' | 'unavailable' | 'form' | 'done'>('loading')
const config = ref<PublicConfig | null>(null)
const step = ref<1 | 2 | 3>(1)

const offerSlug = ref('')
const locationSlugs = ref<string[]>([])
const stepOneError = ref<'chooseOffer' | 'chooseLocation' | null>(null)

const slots = ref<Slot[]>([])
const slotsState = ref<'loading' | 'ready' | 'failed'>('loading')
const slotTaken = ref(false)
const visibleDays = ref(DAYS_PER_PAGE)
const chosen = ref<Slot | null>(null)

const contact = reactive({ name: '', email: '', phone: '', message: '', consent: false })
const website = ref('')
const errors = ref<ContactErrors>({})
const submitting = ref(false)
const submitError = ref<'rateLimited' | 'failed' | null>(null)
const receipt = ref<Receipt | null>(null)

const heading = ref<HTMLElement | null>(null)

const offer = computed(() => config.value?.offers.find((o) => o.slug === offerSlug.value) ?? null)
const days = computed(() => groupByDay(slots.value))
const shownDays = computed(() => days.value.slice(0, visibleDays.value))
const showLocation = computed(() => locationSlugs.value.length > 1)
const privacyLink = computed(() => props.privacyUrl ?? config.value?.privacyUrl ?? null)
const termsLink = computed(() => props.termsUrl ?? config.value?.termsUrl ?? null)

function locationName(slug: string): string {
  return config.value?.locations.find((l) => l.slug === slug)?.name ?? slug
}

/** `Zug – 5 minutes on foot from the station` resp. just the location; never an address (K8). */
function place(slot: Slot): string {
  return slot.area ? `${locationName(slot.location)} – ${slot.area}` : locationName(slot.location)
}

/**
 * The slots of one day per place, in the order of the locations: with several locations the
 * same time may be free at each of them, and a list sorted by time alone is hard to read.
 */
function placesOf(daySlots: Slot[]): { label: string; area: string | null; slots: Slot[] }[] {
  const order = config.value?.locations.map((l) => l.slug) ?? []
  const groups = new Map<string, { label: string; area: string | null; slots: Slot[] }>()
  for (const slot of [...daySlots].sort(
    (a, b) => order.indexOf(a.location) - order.indexOf(b.location),
  )) {
    const label = place(slot)
    const group = groups.get(label) ?? { label, area: slot.area, slots: [] }
    group.slots.push(slot)
    groups.set(label, group)
  }
  return [...groups.values()]
}

async function focusHeading(): Promise<void> {
  await nextTick()
  heading.value?.focus()
}

async function goTo(next: 1 | 2 | 3): Promise<void> {
  step.value = next
  await focusHeading()
}

async function loadSlots(): Promise<void> {
  slotsState.value = 'loading'
  try {
    slots.value = await api.getSlots({
      locations: locationSlugs.value,
      offer: offerSlug.value,
      locale: locale.value,
    })
    visibleDays.value = DAYS_PER_PAGE
    slotsState.value = 'ready'
  } catch {
    slots.value = []
    slotsState.value = 'failed'
  }
}

async function toTimes(): Promise<void> {
  if (!offer.value) {
    stepOneError.value = 'chooseOffer'
    return
  }
  if (locationSlugs.value.length === 0) {
    stepOneError.value = 'chooseLocation'
    return
  }
  stepOneError.value = null
  slotTaken.value = false
  chosen.value = null
  await Promise.all([goTo(2), loadSlots()])
}

async function choose(slot: Slot): Promise<void> {
  chosen.value = slot
  submitError.value = null
  await goTo(3)
}

const FIELD_ORDER: ContactField[] = ['name', 'email', 'phone', 'message', 'consent']

async function focusFirstError(): Promise<void> {
  await nextTick()
  const first = FIELD_ORDER.find((field) => errors.value[field])
  if (first) document.getElementById(`bw-${first}`)?.focus()
}

async function submit(): Promise<void> {
  if (submitting.value || !chosen.value || !offer.value) return
  errors.value = validateContact(contact)
  submitError.value = null
  if (Object.keys(errors.value).length > 0) {
    await focusFirstError()
    return
  }

  submitting.value = true
  const result = await api.submitRequest({
    location: chosen.value.location,
    offer: offer.value.slug,
    start: chosen.value.start,
    name: contact.name.trim(),
    email: contact.email.trim(),
    phone: contact.phone.trim(),
    message: contact.message.trim(),
    website: website.value,
    locale: locale.value,
  })
  submitting.value = false

  if (result.ok) {
    receipt.value = result.receipt
    phase.value = 'done'
    if (result.receipt) emit('submitted', result.receipt)
    await focusHeading()
    return
  }
  if (result.reason === 'slot_unavailable') {
    slotTaken.value = true
    chosen.value = null
    await Promise.all([goTo(2), loadSlots()])
    return
  }
  if (result.reason === 'invalid' && result.field && FIELD_ORDER.includes(result.field as never)) {
    errors.value = { [result.field]: 'checkField' }
    await focusFirstError()
    return
  }
  submitError.value = result.reason === 'rate_limited' ? 'rateLimited' : 'failed'
}

async function loadConfig(): Promise<void> {
  const loaded = await api.getConfig(locale.value)
  const first = config.value === null
  config.value = loaded
  if (!first) return
  // All locations are preselected; a single offer as well.
  locationSlugs.value = loaded.locations.map((l) => l.slug)
  if (loaded.offers.length === 1) offerSlug.value = loaded.offers[0]!.slug
}

onMounted(async () => {
  try {
    await loadConfig()
    const ready = config.value !== null && config.value.offers.length > 0
    phase.value = ready && config.value!.locations.length > 0 ? 'form' : 'unavailable'
  } catch {
    phase.value = 'unavailable'
  }
})

// The host page switched language: translated names and locations come from the API.
watch(locale, async () => {
  if (phase.value !== 'form') return
  try {
    await loadConfig()
    if (step.value === 2) await loadSlots()
  } catch {
    // Keep what is shown; the texts of the form itself have already switched.
  }
})
</script>

<template>
  <!-- `data-api-description` lets programs that read the page find the API behind the form. -->
  <section
    class="bw"
    :aria-label="m.formLabel"
    :lang="locale"
    :data-api-description="`${apiBaseUrl.replace(/\/+$/, '')}/v1/openapi.json`"
  >
    <p v-if="phase === 'loading'" class="bw-status" role="status">{{ m.loading }}</p>

    <p v-else-if="phase === 'unavailable'" class="bw-status bw-error" role="alert">
      {{ m.unavailable }}
    </p>

    <div v-else-if="phase === 'done'" class="bw-done">
      <h2 ref="heading" tabindex="-1" class="bw-heading">{{ m.doneHeading }}</h2>
      <template v-if="receipt && config">
        <p>
          {{ m.notYetConfirmed }}
          {{
            receipt.answerBy
              ? m.answerBy(formatDeadline(receipt.answerBy, config.timezone, m))
              : m.answerSoon
          }}
        </p>
        <dl class="bw-summary">
          <dt>{{ m.offer }}</dt>
          <dd>{{ receipt.offer.name }} ({{ receipt.offer.durationMinutes }} {{ m.minutes }})</dd>
          <dt>{{ m.date }}</dt>
          <dd>{{ formatSlot(receipt.localStart, m) }}</dd>
          <dt>{{ m.place }}</dt>
          <dd>{{ receipt.location.name }}</dd>
          <dt>{{ m.reference }}</dt>
          <dd>{{ receipt.reference }}</dd>
        </dl>
      </template>
      <p v-else>{{ m.mailFollows }}</p>
    </div>

    <form v-else-if="config" class="bw-form" novalidate @submit.prevent="submit">
      <p class="bw-steps" aria-hidden="true">{{ m.step(step, 3) }}</p>

      <!-- Step 1: offer and locations (K1, K2) -->
      <div v-if="step === 1">
        <h2 ref="heading" tabindex="-1" class="bw-heading">{{ m.whatHeading }}</h2>

        <fieldset class="bw-fieldset">
          <legend>{{ m.offer }}</legend>
          <label v-for="o in config.offers" :key="o.slug" class="bw-option">
            <input v-model="offerSlug" type="radio" name="bw-offer" :value="o.slug" />
            <span class="bw-option-text">
              <strong>{{ o.name }}</strong>
              <span
                >{{ o.durationMinutes }} {{ m.minutes }} ·
                {{ formatPrice(o.priceRappen, o.currency) }}</span
              >
            </span>
          </label>
        </fieldset>

        <fieldset v-if="config.locations.length > 1" class="bw-fieldset">
          <legend>{{ m.location }}</legend>
          <label v-for="l in config.locations" :key="l.slug" class="bw-option">
            <input v-model="locationSlugs" type="checkbox" name="bw-location" :value="l.slug" />
            <span class="bw-option-text"
              ><strong>{{ l.name }}</strong></span
            >
          </label>
        </fieldset>

        <p v-if="stepOneError" class="bw-error" role="alert">{{ m[stepOneError] }}</p>
        <div class="bw-actions">
          <button type="button" class="bw-button" @click="toTimes">{{ m.showTimes }}</button>
        </div>
      </div>

      <!-- Step 2: requestable slots, next free first (K3) -->
      <div v-else-if="step === 2">
        <h2 ref="heading" tabindex="-1" class="bw-heading">{{ m.whenHeading }}</h2>
        <p v-if="offer" class="bw-muted">
          {{ offer.name }}, {{ offer.durationMinutes }} {{ m.minutes }} ·
          {{ locationSlugs.map(locationName).join(` ${m.or} `) }}
        </p>
        <p v-if="slotTaken" class="bw-error" role="alert">{{ m.slotTaken }}</p>

        <p v-if="slotsState === 'loading'" class="bw-status" role="status">
          {{ m.loadingTimes }}
        </p>
        <p v-else-if="slotsState === 'failed'" class="bw-error" role="alert">
          {{ m.timesFailed }}
          <button type="button" class="bw-link" @click="loadSlots">{{ m.retry }}</button>
        </p>
        <p v-else-if="days.length === 0" class="bw-status">{{ m.noTimes }}</p>
        <template v-else>
          <section v-for="day in shownDays" :key="day.date" class="bw-day">
            <h3 class="bw-day-title">{{ formatDay(day.date, m) }}</h3>
            <div v-for="group in placesOf(day.slots)" :key="group.label" class="bw-place">
              <h4 v-if="showLocation || group.area" class="bw-place-title">{{ group.label }}</h4>
              <ul class="bw-slots">
                <li v-for="slot in group.slots" :key="`${slot.start}-${slot.location}`">
                  <button
                    type="button"
                    class="bw-slot"
                    :aria-label="`${formatSlot(slot.localStart, m)}, ${group.label}`"
                    @click="choose(slot)"
                  >
                    {{ formatTime(slot.localStart) }}
                  </button>
                </li>
              </ul>
            </div>
          </section>
          <div v-if="days.length > visibleDays" class="bw-actions">
            <button
              type="button"
              class="bw-button bw-secondary"
              @click="visibleDays += DAYS_PER_PAGE"
            >
              {{ m.laterDays }}
            </button>
          </div>
        </template>

        <div class="bw-actions">
          <button type="button" class="bw-link" @click="goTo(1)">{{ m.back }}</button>
        </div>
      </div>

      <!-- Step 3: contact data, hint and consent (K4–K7) -->
      <div v-else-if="chosen && offer">
        <h2 ref="heading" tabindex="-1" class="bw-heading">{{ m.detailsHeading }}</h2>

        <dl class="bw-summary">
          <dt>{{ m.offer }}</dt>
          <dd>
            {{ offer.name }} ({{ offer.durationMinutes }} {{ m.minutes }},
            {{ formatPrice(offer.priceRappen, offer.currency) }})
          </dd>
          <dt>{{ m.date }}</dt>
          <dd>{{ formatSlot(chosen.localStart, m) }}</dd>
          <dt>{{ m.place }}</dt>
          <dd>{{ place(chosen) }}</dd>
        </dl>
        <p>
          <button type="button" class="bw-link" @click="goTo(2)">{{ m.otherTime }}</button>
        </p>

        <div class="bw-field">
          <label for="bw-name">{{ m.name }}</label>
          <input
            id="bw-name"
            v-model="contact.name"
            type="text"
            name="name"
            autocomplete="name"
            maxlength="120"
            required
            :aria-invalid="errors.name ? 'true' : undefined"
            :aria-describedby="errors.name ? 'bw-name-error' : undefined"
          />
          <p v-if="errors.name" id="bw-name-error" class="bw-error">
            {{ m.errors[errors.name] }}
          </p>
        </div>
        <div class="bw-field">
          <label for="bw-email">{{ m.email }}</label>
          <input
            id="bw-email"
            v-model="contact.email"
            type="email"
            name="email"
            autocomplete="email"
            inputmode="email"
            maxlength="254"
            required
            :aria-invalid="errors.email ? 'true' : undefined"
            :aria-describedby="errors.email ? 'bw-email-error' : undefined"
          />
          <p v-if="errors.email" id="bw-email-error" class="bw-error">
            {{ m.errors[errors.email] }}
          </p>
        </div>
        <div class="bw-field">
          <label for="bw-phone">{{ m.phone }}</label>
          <input
            id="bw-phone"
            v-model="contact.phone"
            type="tel"
            name="phone"
            autocomplete="tel"
            inputmode="tel"
            maxlength="30"
            required
            :aria-invalid="errors.phone ? 'true' : undefined"
            :aria-describedby="errors.phone ? 'bw-phone-error' : undefined"
          />
          <p v-if="errors.phone" id="bw-phone-error" class="bw-error">
            {{ m.errors[errors.phone] }}
          </p>
        </div>
        <div class="bw-field">
          <label for="bw-message"
            >{{ m.message }} <span class="bw-muted">{{ m.optional }}</span></label
          >
          <textarea
            id="bw-message"
            v-model="contact.message"
            name="message"
            rows="3"
            maxlength="2000"
            :aria-invalid="errors.message ? 'true' : undefined"
            :aria-describedby="errors.message ? 'bw-message-error' : undefined"
          ></textarea>
          <p v-if="errors.message" id="bw-message-error" class="bw-error">
            {{ m.errors[errors.message] }}
          </p>
        </div>

        <!--
          Honeypot (K7): invisible for people and hidden from assistive technology. The label
          tells anything that reads the raw page (e.g. an AI assistant) to leave it empty.
        -->
        <div class="bw-hp" aria-hidden="true">
          <label for="bw-website">{{ m.leaveEmpty }}</label>
          <input
            id="bw-website"
            v-model="website"
            type="text"
            name="website"
            tabindex="-1"
            autocomplete="off"
          />
        </div>

        <div class="bw-field">
          <label class="bw-consent">
            <input
              id="bw-consent"
              v-model="contact.consent"
              type="checkbox"
              name="consent"
              required
              :aria-invalid="errors.consent ? 'true' : undefined"
              :aria-describedby="errors.consent ? 'bw-consent-error' : undefined"
            />
            <span>
              {{ m.consent
              }}<template v-if="privacyLink">
                (<a :href="privacyLink" target="_blank" rel="noopener">{{ m.privacyPolicy }}</a
                >)</template
              >.
            </span>
          </label>
          <p v-if="errors.consent" id="bw-consent-error" class="bw-error">
            {{ m.errors[errors.consent] }}
          </p>
        </div>

        <p class="bw-hint">
          <!-- Spaces between the sentences are explicit: templates drop them between tags. -->
          {{ m.requestHint(config.answerWithinHours)
          }}<template v-if="!config.requestsHoldSlot">{{ ` ${m.notHeldHint}` }}</template
          ><template v-if="termsLink"
            >{{ ` ${m.termsBefore} `
            }}<a :href="termsLink" target="_blank" rel="noopener">{{ m.terms }}</a
            >{{ m.termsAfter === '.' ? '.' : ` ${m.termsAfter}` }}</template
          >
        </p>

        <p v-if="submitError" class="bw-error" role="alert">{{ m.errors[submitError] }}</p>
        <div class="bw-actions">
          <button type="submit" class="bw-button" :disabled="submitting">
            {{ submitting ? m.sending : m.send }}
          </button>
        </div>
      </div>
    </form>
  </section>
</template>

<style scoped>
/* Fits into the host page (K9): inherits font and text colour, grows with its content. */
.bw {
  --bw-accent: var(--booking-accent, #1f5f5b);
  --bw-on-accent: var(--booking-on-accent, #fff);
  --bw-border: var(--booking-border, rgb(0 0 0 / 25%));
  --bw-error: var(--booking-error, #a4262c);
  --bw-radius: var(--booking-radius, 8px);
  font: inherit;
  color: inherit;
  max-width: 36rem;
}
.bw *,
.bw *::before,
.bw *::after {
  box-sizing: border-box;
}
.bw-heading {
  font-size: 1.25em;
  margin: 0 0 0.75em;
}
.bw-heading:focus {
  outline: none;
}
.bw-steps,
.bw-muted {
  opacity: 0.7;
  font-size: 0.9em;
}
.bw-steps {
  margin: 0 0 0.25em;
}
.bw-fieldset {
  border: 0;
  padding: 0;
  margin: 0 0 1.25em;
}
.bw-fieldset legend {
  font-weight: 600;
  padding: 0;
  margin-bottom: 0.5em;
}
.bw-option {
  display: flex;
  align-items: center;
  gap: 0.75em;
  padding: 0.75em;
  margin-bottom: 0.5em;
  border: 1px solid var(--bw-border);
  border-radius: var(--bw-radius);
  cursor: pointer;
}
.bw-option:has(input:checked) {
  border-color: var(--bw-accent);
  box-shadow: inset 0 0 0 1px var(--bw-accent);
}
.bw-option input {
  width: 1.2em;
  height: 1.2em;
  accent-color: var(--bw-accent);
  flex: none;
}
.bw-option-text {
  display: flex;
  flex-direction: column;
}
.bw-day {
  margin-bottom: 1.25em;
}
.bw-day-title {
  font-size: 1em;
  margin: 0 0 0.5em;
}
.bw-slots {
  list-style: none;
  padding: 0;
  margin: 0;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(5.5em, 1fr));
  gap: 0.5em;
}
.bw-slot {
  width: 100%;
  min-height: 2.75em;
  padding: 0.4em 0.25em;
  font: inherit;
  font-weight: 600;
  color: inherit;
  background: transparent;
  border: 1px solid var(--bw-border);
  border-radius: var(--bw-radius);
  cursor: pointer;
}
.bw-slot:hover,
.bw-slot:focus-visible {
  border-color: var(--bw-accent);
  box-shadow: inset 0 0 0 1px var(--bw-accent);
}
.bw-place + .bw-place {
  margin-top: 0.75em;
}
.bw-place-title {
  font-size: 0.9em;
  font-weight: 400;
  opacity: 0.75;
  margin: 0 0 0.4em;
}
.bw-summary {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 0.25em 1em;
  margin: 0 0 0.75em;
  padding: 0.75em;
  border: 1px solid var(--bw-border);
  border-radius: var(--bw-radius);
}
.bw-summary dt {
  opacity: 0.7;
}
.bw-summary dd {
  margin: 0;
}
.bw-field {
  margin-bottom: 1em;
}
.bw-field > label:not(.bw-consent) {
  display: block;
  font-weight: 600;
  margin-bottom: 0.25em;
}
.bw-field input[type='text'],
.bw-field input[type='email'],
.bw-field input[type='tel'],
.bw-field textarea {
  width: 100%;
  font: inherit;
  /* 16px keeps mobile browsers from zooming in on focus. */
  font-size: max(1em, 16px);
  color: inherit;
  background: transparent;
  padding: 0.6em;
  border: 1px solid var(--bw-border);
  border-radius: var(--bw-radius);
}
.bw-field [aria-invalid='true'] {
  border-color: var(--bw-error);
}
.bw-consent {
  display: flex;
  gap: 0.6em;
  align-items: flex-start;
  cursor: pointer;
}
.bw-consent input {
  width: 1.2em;
  height: 1.2em;
  margin-top: 0.15em;
  accent-color: var(--bw-accent);
  flex: none;
}
.bw-hint {
  font-size: 0.9em;
  padding: 0.75em;
  border-left: 3px solid var(--bw-accent);
  margin: 0 0 1em;
}
.bw-error {
  color: var(--bw-error);
  margin: 0.25em 0 0;
}
.bw-actions {
  margin-top: 1em;
}
.bw-button {
  font: inherit;
  font-weight: 600;
  width: 100%;
  min-height: 2.9em;
  padding: 0.6em 1.2em;
  color: var(--bw-on-accent);
  background: var(--bw-accent);
  border: 1px solid var(--bw-accent);
  border-radius: var(--bw-radius);
  cursor: pointer;
}
.bw-button:disabled {
  opacity: 0.6;
  cursor: progress;
}
.bw-secondary {
  color: inherit;
  background: transparent;
  border-color: var(--bw-border);
}
.bw-link {
  font: inherit;
  color: var(--bw-accent);
  background: none;
  border: 0;
  padding: 0.25em 0;
  text-decoration: underline;
  cursor: pointer;
}
.bw a {
  color: var(--bw-accent);
}
.bw :focus-visible {
  outline: 2px solid var(--bw-accent);
  outline-offset: 2px;
}
.bw-hp {
  position: absolute;
  left: -9999px;
  width: 1px;
  height: 1px;
  overflow: hidden;
}
</style>
