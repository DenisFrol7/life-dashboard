import assert from 'node:assert/strict'
import { test } from 'node:test'
import { catalogParams } from '../src/api/catalog.ts'
import { fetchCatalogWindow } from '../src/utils/catalogPaging.ts'
import { createLatestRequest } from '../src/utils/latestRequest.ts'

test('catalog requests keep query and status with the requested offset', () => {
  const params = catalogParams(50, 50, '  Книга %_ ', 'COMPLETED')
  assert.deepEqual(Object.fromEntries(params), { offset: '50', limit: '50', query: 'Книга %_', status: 'COMPLETED' })
  assert.deepEqual(Object.fromEntries(catalogParams(0, 50, '  ', '')), { offset: '0', limit: '50' })
})

test('restoring the displayed games uses bounded pages and stops at the filtered total', async () => {
  const calls = []
  const result = await fetchCatalogWindow(async (offset, limit) => {
    calls.push([offset, limit])
    return { items: Array.from({ length: Math.min(limit, 173 - offset) }, (_, index) => offset + index), totalItems: 173 }
  }, 0, 250, () => true)
  assert.deepEqual(calls, [[0, 100], [100, 73]])
  assert.equal(result.items.length, 173)
  assert.equal(result.items.at(-1), 172)
})

test('invalidating a pending game page suppresses additional requests and stale results', async () => {
  const requests = createLatestRequest()
  let release
  const calls = []
  const pending = requests.run(current => fetchCatalogWindow((offset, limit) => {
    calls.push([offset, limit])
    return new Promise(resolve => { release = resolve })
  }, 0, 150, current), {
    onSuccess: () => assert.fail('Outdated results must not be shown'),
    onError: reason => assert.fail(String(reason)),
  })
  requests.invalidate()
  release({ items: Array.from({ length: 100 }, (_, index) => index), totalItems: 150 })
  await pending
  assert.deepEqual(calls, [[0, 100]])
})

test('loading more begins at the server offset and makes one request', async () => {
  const result = await fetchCatalogWindow(async (offset, limit) => {
    assert.equal(offset, 50)
    assert.equal(limit, 50)
    return { items: [50, 51], totalItems: 52 }
  }, 50, 50, () => true)
  assert.deepEqual(result.items, [50, 51])
})
