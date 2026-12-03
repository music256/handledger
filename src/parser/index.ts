import type { ParsedHand } from '../types'
import { parseACR } from './acrParser'
import { parseGG } from './ggParser'
export { decodeText, handBlocks as splitHands } from './text'

export function parseHand(raw: string): ParsedHand | null {
  return raw.startsWith('Poker Hand #') ? parseGG(raw) :
    raw.startsWith('Hand #') ? parseACR(raw) : parseGG(raw) ?? parseACR(raw)
}
