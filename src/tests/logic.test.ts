import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatLakh, croreToLakh, minNextBid, incrementAt } from '../lib/money'
import { toCsv } from '../services/export'

const rules = [{ from: 0, inc: 10 }, { from: 100, inc: 20 }, { from: 200, inc: 25 }, { from: 500, inc: 50 }, { from: 1000, inc: 100 }]

test('csv export quotes commas and quotes', () => {
  assert.equal(toCsv([{ a: 'x,y', b: 'say "hi"', c: 1 }]), 'a,b,c\r\n"x,y","say ""hi""",1')
})
test('money formatting', () => {
  assert.equal(formatLakh(200), '₹2 Cr'); assert.equal(formatLakh(75), '₹75 L'); assert.equal(formatLakh(null), '—'); assert.equal(formatLakh(225), '₹2.25 Cr')
})
test('crore input parsing', () => {
  assert.equal(croreToLakh('2.5'), 250); assert.equal(croreToLakh('abc'), null); assert.equal(croreToLakh('0.3'), 30)
})
test('minimum next bid follows slabs', () => {
  assert.equal(minNextBid(200, null, rules, true, null), 200)
  assert.equal(minNextBid(200, 200, rules, true, null), 225)
  assert.equal(minNextBid(30, 90, rules, true, null), 100)
  assert.equal(minNextBid(30, 100, rules, true, null), 120)
  assert.equal(minNextBid(30, 1000, rules, true, null), 1100)
  assert.equal(minNextBid(30, 100, rules, false, 50), 150)
  assert.equal(incrementAt(499, rules, null), 25)
})
