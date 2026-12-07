export interface MailAttachment {
  filename: string
  content: string | Uint8Array
  contentType: string
}

/** A plain-text e-mail. */
export interface MailMessage {
  to: string
  subject: string
  text: string
  replyTo?: string
  attachments?: MailAttachment[]
}

/** Sends e-mails; injected so that tests never send anything. */
export interface Mailer {
  send(message: MailMessage): Promise<void>
}

/** Collects e-mails instead of sending them – for tests. */
export class InMemoryMailer implements Mailer {
  readonly sent: MailMessage[] = []
  /** Set to make the next sends fail. */
  failure: Error | null = null

  async send(message: MailMessage): Promise<void> {
    if (this.failure) throw this.failure
    this.sent.push(message)
  }
}

/**
 * Development only: prints e-mails to the console instead of sending them.
 * The output contains personal data, so this must never be used with real requests.
 */
export class LogMailer implements Mailer {
  constructor(private readonly log: (line: string) => void) {}

  async send(message: MailMessage): Promise<void> {
    const attachments = (message.attachments ?? []).map((a) => a.filename).join(', ')
    this.log(
      [
        '--- E-mail (not sent, MAIL_TRANSPORT=log) ---',
        `To: ${message.to}`,
        ...(message.replyTo ? [`Reply-To: ${message.replyTo}`] : []),
        `Subject: ${message.subject}`,
        ...(attachments ? [`Attachments: ${attachments}`] : []),
        '',
        message.text,
        '---',
      ].join('\n'),
    )
  }
}
