import type { ParsedHand } from '../types.js'
import { parseACR } from './acrParser.js'
import { parseGG } from './ggParser.js'
export { decodeText, handBlocks as splitHands } from './text.js'

export function parseHand(raw: string): ParsedHand | null {
  return raw.startsWith('Poker Hand #') ? parseGG(raw) :
    raw.startsWith('Hand #') ? parseACR(raw) : parseGG(raw) ?? parseACR(raw)
}
