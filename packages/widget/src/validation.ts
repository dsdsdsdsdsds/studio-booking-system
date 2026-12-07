export interface ContactForm {
  name: string
  email: string
  phone: string
  message: string
  consent: boolean
}

export type ContactField = keyof ContactForm
export type ContactErrors = Partial<Record<ContactField, string>>

// Same rules as the API (`apps/api/src/routes/requests.schema.ts`), so that errors show up
// before sending. The API stays the authority.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const PHONE = /^\+?[0-9][0-9 ()/.-]{4,28}[0-9]$/

export function validateContact(form: ContactForm): ContactErrors {
  const errors: ContactErrors = {}
  const name = form.name.trim()
  if (name.length < 2) errors.name = 'Bitte gib deinen Namen an.'
  else if (name.length > 120) errors.name = 'Der Name ist zu lang.'

  if (!EMAIL.test(form.email.trim()) || form.email.trim().length > 254) {
    errors.email = 'Bitte gib eine gültige E-Mail-Adresse an.'
  }
  if (!PHONE.test(form.phone.trim())) {
    errors.phone = 'Bitte gib eine Telefonnummer an, z. B. 079 123 45 67.'
  }
  if (form.message.length > 2000) errors.message = 'Die Nachricht ist zu lang (max. 2000 Zeichen).'
  if (!form.consent) errors.consent = 'Bitte stimme der Datenschutzerklärung zu.'
  return errors
}
