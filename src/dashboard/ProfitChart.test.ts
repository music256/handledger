import {describe,expect,it} from 'vitest'
import {makeProfitGeometry,money} from './ProfitChart'

describe('profit chart geometry', () => {
  it('starts every series at zero and includes final hand', () => {
    const geo = makeProfitGeometry([{key:'GG:test',handId:'test',net:6,showdown:-2,nonShowdown:8}])
    expect(geo.paths[0]).toContain('M78,'+geo.y(0).toFixed(2))
    expect(geo.paths[2]).toContain('L936.00,'+geo.y(8).toFixed(2))
  })
  it('retains a one-hand peak while bounding path work for large data sets', () => {
    const points = Array.from({length:50000},(_,i) => ({key:''+i,handId:''+i,net:i===3212?250:0,showdown:0,nonShowdown:0}))
    const geo = makeProfitGeometry(points)
    expect(geo.paths[0]).toContain('L'+geo.x(3213).toFixed(2)+','+geo.y(250).toFixed(2))
    expect(geo.paths[0].split('L').length).toBeLessThan(3500)
  })
  it('formats units, sign and fractions independently',()=>{
    expect(money(-0.37,'usd',true)).toBe('−$0.37')
    expect(money(37.5,'bb',true)).toBe('+37.5 bb')
    expect(money(-0,'usd',true)).toBe('$0.00')
  })
})
