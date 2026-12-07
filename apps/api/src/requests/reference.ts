import { randomInt } from 'node:crypto'

/** Without 0/O, 1/I/L and U: easy to read out on the phone and to type from an e-mail. */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ'

/** Request number such as `A-7K3M9Q`. Random, so it reveals neither count nor order. */
export function generateReference(): string {
  let code = ''
  for (let i = 0; i < 6; i++) code += ALPHABET[randomInt(ALPHABET.length)]
  return `A-${code}`
}
