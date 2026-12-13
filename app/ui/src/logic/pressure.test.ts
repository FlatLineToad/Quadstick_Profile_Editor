// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { formatKpa, position, markerPosition, levelText, barZones, REST_BAND_PCT } from './pressure'

describe('pressure bar of a sensor (sip on the left, puff on the right)', () => {
  it('the marker stays still in the center with the noise of a tube at rest, and follows any real pressure', () => {
    // At rest the reading wanders by about ±0.1 % of full scale (rev05b bench, 2026-11-30): the marker does not move.
    for (const noise of [0, 0.1, -0.1, 0.4, -0.6, 0.99, -0.99]) expect(markerPosition(noise)).toBe(50)
    expect(REST_BAND_PCT).toBe(1)
    // From the band on, it is where `position` puts it.
    expect(markerPosition(1)).toBe(position(1))
    expect(markerPosition(-1.5)).toBe(position(-1.5))
    expect(markerPosition(40)).toBe(70)
    expect(markerPosition(-250)).toBe(0)
  })


  it('0 is in the center and full scale at the ends', () => {
    expect(position(0)).toBe(50)
    expect(position(100)).toBe(100)
    expect(position(-100)).toBe(0)
    expect(position(40)).toBe(70)
    expect(position(-250)).toBe(0)
  })

  it('three zones per side: soft (soft→hard), hard (hard→maximum) and maximum (maximum→end)', () => {
    const z = barZones([8, 40, 70], [10, 50, 80], 0)
    expect(z).toHaveLength(6)
    expect(z.find((x) => x.side === 'puff' && x.kind === 'soft')).toMatchObject({ from: 55, to: 75, active: false })
    expect(z.find((x) => x.side === 'puff' && x.kind === 'maximum')).toMatchObject({ from: 90, to: 100 })
    expect(z.find((x) => x.side === 'sip' && x.kind === 'soft')).toMatchObject({ from: 30, to: 46 })
    expect(z.find((x) => x.side === 'sip' && x.kind === 'hard')).toMatchObject({ from: 15, to: 30 })
  })

  it('the zone of the level the controller says is marked', () => {
    const soft = barZones([8, 40, 70], [8, 40, 70], -1).filter((x) => x.active)
    expect(soft.map((x) => `${x.side} ${x.kind}`)).toEqual(['sip soft'])
    const hard = barZones([8, 40, 70], [8, 40, 70], 2).filter((x) => x.active)
    expect(hard.map((x) => `${x.side} ${x.kind}`)).toEqual(['puff hard', 'puff maximum'])
  })

  it('the level in words', () => {
    expect(levelText(0)).toBe('reposo')
    expect(levelText(1)).toBe('soplo suave')
    expect(levelText(-2)).toBe('sorbo fuerte')
  })

  it('kPa with a comma and two decimals, without «-0,00»', () => {
    expect(formatKpa(0.623)).toBe('0,62 kPa')
    expect(formatKpa(-1.2)).toBe('-1,20 kPa')
    expect(formatKpa(-0.001)).toBe('0,00 kPa')
  })
})
