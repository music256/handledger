import { parseCashHand } from './shared.js'

export function parseACR(raw: string) {
  const match = /^\uFEFF?Hand #([^\s]+)\s+-\s+Hold['’]?em \(No Limit\)\s+-\s+\$/i.exec(raw)
  return match ? parseCashHand(raw,'ACR',match[1]) : null
}
