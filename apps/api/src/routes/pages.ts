import type { Context } from 'hono'
import { html } from 'hono/html'
import type { HtmlEscapedString } from 'hono/utils/html'
import type { Locale } from '../i18n/locale'

/** Helpers shared by the small server-rendered pages behind signed links. */
export type Page = HtmlEscapedString | Promise<HtmlEscapedString>

export function layout(locale: Locale, title: string, body: Page): Page {
  return html`<!doctype html>
    <html lang="${locale}">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex, nofollow" />
        <title>${title}</title>
        <style>
          body {
            font:
              16px/1.5 system-ui,
              sans-serif;
            max-width: 34rem;
            margin: 0 auto;
            padding: 1rem;
            color: #1c1c1c;
            background: #fff;
          }
          h1 {
            font-size: 1.3rem;
          }
          h2 {
            font-size: 1.1rem;
            margin-top: 1.5rem;
          }
          h3 {
            font-size: 1rem;
            margin: 1rem 0 0.25rem;
          }
          dl {
            display: grid;
            grid-template-columns: 8rem 1fr;
            gap: 0.25rem 0.75rem;
          }
          dt {
            color: #555;
          }
          dd {
            margin: 0;
            overflow-wrap: anywhere;
          }
          ul {
            padding-left: 1.2rem;
          }
          ul.plain {
            list-style: none;
            padding: 0;
          }
          ul.plain li {
            padding: 0.2rem 0;
          }
          .notice {
            padding: 0.75rem;
            border-radius: 6px;
            background: #e8f4ea;
          }
          .error {
            background: #fbe9e7;
          }
          .muted {
            color: #555;
          }
          form {
            margin: 1.25rem 0;
          }
          button {
            font: inherit;
            padding: 0.6rem 1rem;
            border-radius: 6px;
            border: 1px solid #1c1c1c;
            background: #1c1c1c;
            color: #fff;
            cursor: pointer;
          }
          button.secondary {
            background: #fff;
            color: #1c1c1c;
          }
          textarea,
          input[type='text'],
          select {
            font: inherit;
            width: 100%;
            box-sizing: border-box;
            margin: 0.25rem 0 0.5rem;
          }
          .field-error {
            color: #b3261e;
            font-size: 0.9rem;
            margin: 0 0 0.5rem;
          }
          .hint {
            color: #555;
            font-size: 0.9rem;
            margin: 0 0 0.5rem;
          }
          .card {
            border: 1px solid #ddd;
            border-radius: 6px;
            padding: 0.75rem;
            margin: 0.5rem 0;
            overflow-wrap: anywhere;
          }
          .actions {
            display: flex;
            gap: 1rem;
            align-items: center;
            margin-top: 0.5rem;
          }
          form.inline {
            display: inline;
            margin: 0;
          }
          button.link {
            border: 0;
            padding: 0;
            background: none;
            color: #0b57d0;
            text-decoration: underline;
          }
          label.check {
            display: inline-block;
            min-width: 5.5rem;
            padding: 0.2rem 0;
          }
          nav {
            display: flex;
            flex-wrap: wrap;
            gap: 0.25rem 1rem;
            justify-content: space-between;
            margin: 1rem 0;
          }
        </style>
      </head>
      <body>
        ${body}
      </body>
    </html>`
}

/** A labelled text field with an optional hint and error message below it. */
export function textInput(
  name: string,
  label: string,
  value: string,
  extra: { hint?: string | undefined; error?: string | undefined } = {},
): Page {
  return html`<label for="${name}">${label}</label>
    <input type="text" id="${name}" name="${name}" value="${value}" maxlength="2000" />
    ${extra.hint ? html`<p class="hint">${extra.hint}</p>` : ''}
    ${extra.error ? html`<p class="field-error">${extra.error}</p>` : ''}`
}

/** A labelled selection; `value` is the chosen one. */
export function selectInput(
  name: string,
  label: string,
  choices: [value: string, label: string][],
  value: string,
  error?: string,
): Page {
  return html`<label for="${name}">${label}</label>
    <select id="${name}" name="${name}">
      ${choices.map(([choice, text]) =>
        choice === value
          ? html`<option value="${choice}" selected>${text}</option>`
          : html`<option value="${choice}">${text}</option>`,
      )}
    </select>
    ${error ? html`<p class="field-error">${error}</p>` : ''}`
}

/** A row of a definition list; nothing if there is no value. */
export function row(label: string, value: string | null | undefined): Page | '' {
  return value
    ? html`<dt>${label}</dt>
        <dd>${value}</dd>`
    : ''
}

export function respond(c: Context, page: Page, status: 200 | 404 | 422 = 200) {
  // The pages show personal data: never cache them, never leak the link as referrer.
  c.header('Cache-Control', 'no-store')
  c.header('Referrer-Policy', 'no-referrer')
  c.header('X-Robots-Tag', 'noindex, nofollow')
  c.header(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'",
  )
  return c.html(page, status)
}
