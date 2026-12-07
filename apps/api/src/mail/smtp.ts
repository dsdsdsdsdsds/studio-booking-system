import { createTransport } from 'nodemailer'
import type { Mailer, MailMessage } from './mailer'

export interface SmtpOptions {
  /** e.g. `smtps://user:password@smtp.example.com:465` */
  url: string
  /** Sender, e.g. `Studio <termine@example.com>`. */
  from: string
  timeoutMs?: number
}

/** Sends e-mails through any SMTP server (works with practically every mail provider). */
export class SmtpMailer implements Mailer {
  private readonly transport: ReturnType<typeof createTransport>

  constructor(private readonly options: SmtpOptions) {
    const timeout = options.timeoutMs ?? 15_000
    this.transport = createTransport(options.url, {
      connectionTimeout: timeout,
      greetingTimeout: timeout,
      socketTimeout: timeout,
    })
  }

  async send(message: MailMessage): Promise<void> {
    await this.transport.sendMail({
      from: this.options.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      ...(message.replyTo ? { replyTo: message.replyTo } : {}),
      ...(message.attachments
        ? {
            attachments: message.attachments.map((a) => ({
              ...a,
              content: typeof a.content === 'string' ? a.content : Buffer.from(a.content),
            })),
          }
        : {}),
    })
  }
}
