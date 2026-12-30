-- The seed never changes existing products, so correct the ones already stored.
-- Every size now reads width × depth × height. Capacity moves to the description.
UPDATE products p SET dimensions = fix.new
FROM (VALUES
  (2, 'Ø 31 × 32 cm', '31 × 31 × 32 cm'),
  (4, 'Ø 38 × 42 cm', '38 × 38 × 42 cm'),
  (5, 'Ø 36 × 43 cm', '36 × 36 × 43 cm'),
  (7, '220 ml · Ø 15 cm saucer', '16 × 15 × 9 cm'),
  (8, 'Ø 40 × 46 cm', '40 × 40 × 46 cm'),
  (9, '130 × 180 cm', '130 × 180 × 1 cm'),
  (10, 'Ø 21 × 12 cm', '21 × 21 × 12 cm'),
  (11, 'Ø 20 × 30 cm', '20 × 20 × 30 cm'),
  (12, '1.2 L · 23 cm tall', '20 × 12 × 23 cm')
) AS fix(id, old, new)
WHERE p.id = fix.id AND p.dimensions = fix.old;

UPDATE products p SET description = replace(p.description, fix.old, fix.new)
FROM (VALUES
  (7, 'The low rounded cup leaves room for a little extra foam.',
    'The low rounded cup holds 220 ml, with room for a little extra foam.'),
  (12, 'balances a straight-sided jug in warm amber.',
    'balances a straight-sided 1.2 L jug in warm amber.')
) AS fix(id, old, new)
WHERE p.id = fix.id;
