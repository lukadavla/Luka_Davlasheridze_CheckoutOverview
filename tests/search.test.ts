import { expect, it } from 'vitest';
import { products } from '../server/catalog.js';
import { matchesSearch } from '../src/search.js';

const find = (query: string) => products.filter(product => matchesSearch(product, query)).map(product => product.name);

it.each([
  ['lamp', ['Dome Table Lamp', 'Halo Lamp']],
  ['  LAMP dome ', ['Dome Table Lamp']],
  ['cup & saucer', ['Sol Cup & Saucer']],
  ['lighting', ['Dome Table Lamp', 'Luna Lantern', 'Halo Lamp']],
  ['furniture chair', ['Moss Lounge Chair', 'Arc Dining Chair']],
])('finds products by name and category for "%s"', (query, names) => {
  expect(find(query)).toEqual(names);
});

it('ignores materials, descriptions and the middle of words', () => {
  expect(find('walnut')).toEqual([]);
  expect(find('amp')).toEqual([]);
  expect(find('')).toHaveLength(products.length);
});
