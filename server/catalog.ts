import type { Pool } from 'pg';
import type { Product } from '../shared/types.js';

export const products: Product[] = [
  {
    id: 1, name: 'Moss Lounge Chair', category: 'Furniture', image: '/products/01.webp',
    priceCents: 64900, stock: 6, material: 'Olive bouclé', dimensions: '86 × 82 × 68 cm',
    description: 'A low seat with a generous curve. Soft olive upholstery wraps around the back and arms in one continuous sweep.',
  },
  {
    id: 2, name: 'Dome Table Lamp', category: 'Lighting', image: '/products/02.webp',
    priceCents: 16900, stock: 9, material: 'Lacquered steel', dimensions: '31 × 31 × 32 cm',
    description: 'A glossy persimmon shade casts a pool of light over a bedside table or reading nook. An inline switch keeps the silhouette simple.',
  },
  {
    id: 3, name: 'Loop Vase', category: 'Decor', image: '/products/04.webp',
    priceCents: 7900, stock: 2, material: 'Glazed ceramic', dimensions: '24 × 10 × 26 cm',
    description: 'An asymmetric loop of deep cobalt ceramic with a narrow opening for a single stem. The glossy glaze catches the light from every angle.',
  },
  {
    id: 4, name: 'Pebble Stool', category: 'Furniture', image: '/products/03.webp',
    priceCents: 28900, stock: 8, material: 'Polished steel', dimensions: '38 × 38 × 42 cm',
    description: 'Three rounded legs and a mirror finish give this small stool a playful profile. Pull it up as an extra seat or a low side table.',
  },
  {
    id: 5, name: 'Luna Lantern', category: 'Lighting', image: '/products/06.webp',
    priceCents: 12900, stock: 4, material: 'Rice paper and bamboo', dimensions: '36 × 36 × 43 cm',
    description: 'Thin bamboo ribs trace the curves of a paper globe. Raised on three fine wire feet, the shade diffuses light in every direction.',
  },
  {
    id: 6, name: 'Arc Dining Chair', category: 'Furniture', image: '/products/05.webp',
    priceCents: 24900, stock: 12, material: 'Oak veneer and chrome', dimensions: '47 × 51 × 79 cm',
    description: 'A curved oak back and gently scooped seat rest on a slender tubular frame. Light enough to move from desk to dining table.',
  },
  {
    id: 7, name: 'Sol Cup & Saucer', category: 'Tableware', image: '/products/07.webp',
    priceCents: 3450, stock: 14, material: 'Glazed stoneware', dimensions: '16 × 15 × 9 cm',
    description: 'A wide loop handle and a matching saucer in butter yellow. The low rounded cup holds 220 ml, with room for a little extra foam.',
  },
  {
    id: 8, name: 'Stack Side Table', category: 'Furniture', image: '/products/08.webp',
    priceCents: 31900, stock: 3, material: 'Solid walnut', dimensions: '40 × 40 × 46 cm',
    description: 'Two turned wooden spheres support a broad circular top. The natural grain runs around the base of this compact bedside table.',
  },
  {
    id: 9, name: 'Check Throw', category: 'Decor', image: '/products/11.webp',
    priceCents: 11900, stock: 7, material: 'Brushed wool', dimensions: '130 × 180 × 1 cm',
    description: 'An oversized checkerboard in cobalt and cream, finished with a soft fringe. Drape it over a chair or fold it at the foot of a bed.',
  },
  {
    id: 10, name: 'Flute Bowl', category: 'Tableware', image: '/products/10.webp',
    priceCents: 5600, stock: 5, material: 'Ribbed glass', dimensions: '21 × 21 × 12 cm',
    description: 'A footed serving bowl with fine ribs in translucent forest green. Deep enough for fruit, with a wide opening for sharing.',
  },
  {
    id: 11, name: 'Halo Lamp', category: 'Lighting', image: '/products/09.webp',
    priceCents: 13900, stock: 1, material: 'Powder-coated aluminum', dimensions: '20 × 20 × 30 cm',
    description: 'The slim disc shade directs light downward. A compact base and blush finish suit a small desk or a bedside shelf.',
  },
  {
    id: 12, name: 'Amber Pitcher', category: 'Tableware', image: '/products/12.webp',
    priceCents: 4850, stock: 10, material: 'Borosilicate glass', dimensions: '20 × 12 × 23 cm',
    description: 'A generous loop handle balances a straight-sided 1.2 L jug in warm amber. The formed lip pours neatly at the table.',
  },
];

// Rerunning the seed must never reset a price or replenish purchased stock.
export async function seed(pool: Pool) {
  await pool.query(`
    INSERT INTO products (id, name, category, description, material, dimensions, image, price_cents, stock)
    SELECT id, name, category, description, material, dimensions, image, "priceCents", stock
    FROM jsonb_to_recordset($1::jsonb) AS p(
      id integer, name text, category text, description text, material text,
      dimensions text, image text, "priceCents" integer, stock integer
    ) ON CONFLICT (id) DO NOTHING
  `, [JSON.stringify(products)]);
}
