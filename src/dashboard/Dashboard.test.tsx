import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import Dashboard from './Dashboard'

describe('Dashboard presentation', () => {
  it.each([
    ['th', 'ภาพรวมการเล่น', 'ยังไม่มีแฮนด์ในช่วงที่เลือก', 'ดูแฮนด์'],
    ['en', 'Performance overview', 'No hands in the selected range yet', 'Review hands'],
  ] as const)('renders zero-data view, review cross-links and benchmark cautions in %s', (lang,title, empty, review) => {
    const result = renderToStaticMarkup(<Dashboard hands={[]} lang={lang} unit="bb" onReview={() => {}} />)
    expect(result).toContain(title)
    expect(result).toContain(empty)
    expect(result).toContain(review)
    expect(result).toContain('VPIP')
    expect(result).toContain('C-Bet Flop')
    expect(result).toContain('6-max 100bb')
    expect(result).toContain('n=0')
  })
})
