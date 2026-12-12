import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compareVersions, covers, parseDatapackName, siteVersion } from '../lib/vanillatweaks.js'

test('parseDatapackName reads Vanilla Tweaks data pack file names', () => {
  assert.deepEqual(parseDatapackName('/w/datapacks/more mob heads v2.20.1 (MC 26.3).zip'), { name: 'more mob heads', version: '2.20.1' })
  assert.deepEqual(parseDatapackName('afk display v1.1.12 (MC 1.21-1.21.6).zip'), { name: 'afk display', version: '1.1.12' })
  assert.equal(parseDatapackName('Universal Dying 1.21.6.zip'), undefined)
  assert.equal(parseDatapackName('armor_statues_v2.18.1.zip'), undefined)
})

test('siteVersion keeps the first two parts', () => {
  assert.equal(siteVersion('1.21.8'), '1.21')
  assert.equal(siteVersion('26.4'), '26.4')
})

test('covers checks the catalogue range', () => {
  assert.ok(covers('(MC 1.21-1.21.11)', '1.21.8'))
  assert.ok(!covers('(MC 1.21-1.21.6)', '1.21.8'))
  assert.ok(covers('(MC 26.4)', '26.4'))
  assert.ok(covers('(MC 26.4)', '26.4.1'))
  assert.ok(!covers('(MC 26.4)', '26.3'))
  assert.ok(covers(undefined, '26.4'))
})

test('compareVersions compares numerically', () => {
  assert.ok(compareVersions('2.20.10', '2.20.9') > 0)
  assert.equal(compareVersions('1.1.2', '1.1.2'), 0)
})
