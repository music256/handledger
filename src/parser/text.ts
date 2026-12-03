/** Decode common PokerCraft and WPN text encodings without modifying line endings. */
export function decodeText(input: ArrayBuffer | Uint8Array): string {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder('utf-8').decode(bytes);
  // BOM-less UTF-16 is common in Windows exports. The HH header starts ASCII.
  const pairs = Math.min(64, bytes.length >> 1);
  if (pairs >= 8) {
    let even = 0, odd = 0;
    for (let i = 0; i < pairs * 2; i += 2) {
      if (bytes[i] === 0) even++;
      if (bytes[i + 1] === 0) odd++;
    }
    if (odd >= pairs * 0.65 && even <= pairs * 0.1) return new TextDecoder('utf-16le').decode(bytes);
    if (even >= pairs * 0.65 && odd <= pairs * 0.1) return new TextDecoder('utf-16be').decode(bytes);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

export const HAND_HEADER = /^(?:Poker Hand #[^:\r\n]+: Hold['’]?em No Limit[^\r\n]*|Hand #[^\s]+ - Hold['’]?em \(No Limit\) - [^\r\n]+)$/gim;

/** Yield original source spans rather than trim and rejoin decoded lines. */
export function* handBlocks(text: string): Generator<string> {
  const re = new RegExp(HAND_HEADER.source, HAND_HEADER.flags);
  let start: number | undefined;
  for (let match = re.exec(text); match; match = re.exec(text)) {
    if (start !== undefined) yield text.slice(start, match.index);
    start = match.index;
  }
  if (start !== undefined) yield text.slice(start);
}
