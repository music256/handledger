import { parseCashHand } from './shared.js'

export function parseGG(raw: string) {
  const match = /^\uFEFF?Poker Hand #([^:\s]+):\s+Hold['’]?em No Limit\b/i.exec(raw)
  return match ? parseCashHand(raw,'GG',match[1]) : null
}
