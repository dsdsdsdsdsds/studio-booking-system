import type { Messages } from './messages'

export interface ContactForm {
  name: string
  email: string
  phone: string
  message: string
  consent: boolean
}

export type ContactField = keyof ContactForm
/** Which message of `Messages['errors']` applies to a field. */
export type ContactErrors = Partial<Record<ContactField, keyof Messages['errors']>>

// Same rules as the API (`apps/api/src/routes/requests.schema.ts`), so that errors show up
// before sending. The API stays the authority.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const PHONE = /^\+?[0-9][0-9 ()/.-]{4,28}[0-9]$/

export function validateContact(form: ContactForm): ContactErrors {
  const errors: ContactErrors = {}
  const name = form.name.trim()
  if (name.length < 2) errors.name = 'name'
  else if (name.length > 120) errors.name = 'nameTooLong'

  if (!EMAIL.test(form.email.trim()) || form.email.trim().length > 254) errors.email = 'email'
  if (!PHONE.test(form.phone.trim())) errors.phone = 'phone'
  if (form.message.length > 2000) errors.message = 'messageTooLong'
  if (!form.consent) errors.consent = 'consent'
  return errors
}
