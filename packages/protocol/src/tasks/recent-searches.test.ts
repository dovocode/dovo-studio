import { expect, it } from 'vite-plus/test'
import { addRecentSearch, removeRecentSearch } from './recent-searches.js'

it('deduplicates case-insensitively, keeps newest first, and caps at 10', () => {
  let list: string[] = []
  for (let i = 1; i <= 12; i++) list = addRecentSearch(list, `query ${i}`)
  expect(list).toHaveLength(10)
  expect(list[0]).toBe('query 12')
  expect(list[9]).toBe('query 3')

  list = addRecentSearch(list, '  QUERY 5  ')
  expect(list[0]).toBe('QUERY 5')
  expect(list).toHaveLength(10)

  expect(addRecentSearch(list, 'a')).toEqual(list)
  expect(removeRecentSearch(list, 'query 5')).not.toContain('QUERY 5')
})
