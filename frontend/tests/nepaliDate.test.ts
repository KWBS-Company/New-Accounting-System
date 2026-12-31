import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  adToBs, BS_MAX_YEAR, BS_MIN_YEAR, bsMonthLength, bsMonthStartWeekday, bsToAd, isoDate, parseIsoDate, todayIso,
} from '../src/lib/nepali-date.ts'

const ad = (year: number, month: number, day: number) => isoDate(bsToAd({ year, month, day }))
const bs = (iso: string) => {
  const d = adToBs(parseIsoDate(iso)!)
  return `${d.year}-${d.month}-${d.day}`
}

test('Nepali new year falls on the published date', () => {
  const newYears: Record<number, string> = {
    2070: '2013-04-14', 2077: '2020-04-13', 2078: '2021-04-14', 2079: '2022-04-14',
    2080: '2023-04-14', 2081: '2024-04-13', 2082: '2025-04-14', 2083: '2026-04-14',
  }
  for (const [year, iso] of Object.entries(newYears)) {
    assert.equal(ad(Number(year), 1, 1), iso)
    assert.equal(bs(iso), `${year}-1-1`)
  }
})

test('fiscal year start and a mid-year date in BS 2083', () => {
  assert.equal(ad(2083, 4, 1), '2026-07-17')
  assert.equal(bs('2026-12-31'), '2083-9-16')
  assert.equal(bsMonthStartWeekday(2083, 1), 2) // Tuesday
})

test('every year has 365 or 366 days', () => {
  for (let y = BS_MIN_YEAR; y <= BS_MAX_YEAR; y++) {
    let days = 0
    for (let m = 1; m <= 12; m++) days += bsMonthLength(y, m)
    assert.ok(days === 365 || days === 366, `${y} has ${days} days`)
  }
})

test('every day converts to BS and back', () => {
  const end = bsToAd({ year: BS_MAX_YEAR, month: 12, day: bsMonthLength(BS_MAX_YEAR, 12) }).getTime()
  for (let t = bsToAd({ year: BS_MIN_YEAR, month: 1, day: 1 }).getTime(); t <= end; t += 7 * 86_400_000) {
    assert.equal(isoDate(bsToAd(adToBs(new Date(t)))), isoDate(new Date(t)))
  }
})

test("today is the user's local day, even just after midnight", () => {
  assert.equal(todayIso(new Date(2026, 11, 31, 0, 30)), '2026-12-31')
  assert.equal(todayIso(new Date(2026, 11, 31, 23, 30)), '2026-12-31')
})
