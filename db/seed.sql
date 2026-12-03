-- Seed de desenvolvimento. Idempotente: reexecutar restaura nomes, preços e estoque.
-- O id do produto é gerado pela sequence; o estoque é ligado ao produto pelo sku.

INSERT INTO products (sku, name, price_cents) VALUES
  ('CASE-IP15-BLK',   'Capa iPhone 15 Silicone Preta',          7990),
  ('CASE-IP15-CLR',   'Capa iPhone 15 Transparente',            4990),
  ('CASE-IP16-BLU',   'Capa iPhone 16 Silicone Azul',           8990),
  ('CASE-IP16PM-BLK', 'Capa iPhone 16 Pro Max Couro Preta',    14990),
  ('CASE-S24-CLR',    'Capa Galaxy S24 Transparente',           4590),
  ('CASE-S24U-GRN',   'Capa Galaxy S24 Ultra Antichoque Verde', 9990),
  ('CASE-MG84-RED',   'Capa Moto G84 Silicone Vermelha',        3990),
  ('CASE-A55-PNK',    'Capa Galaxy A55 Silicone Rosa',          3490)
ON CONFLICT (sku) DO UPDATE
  SET name = EXCLUDED.name, price_cents = EXCLUDED.price_cents;

INSERT INTO stock (product_id, available)
SELECT p.id, s.available
  FROM (VALUES
    ('CASE-IP15-BLK',   25),
    ('CASE-IP15-CLR',   40),
    ('CASE-IP16-BLU',   10),
    ('CASE-IP16PM-BLK',  3),
    ('CASE-S24-CLR',    30),
    ('CASE-S24U-GRN',    5),
    ('CASE-MG84-RED',   15),
    ('CASE-A55-PNK',     0)
  ) AS s (sku, available)
  JOIN products p ON p.sku = s.sku
ON CONFLICT (product_id) DO UPDATE
  SET available = EXCLUDED.available, updated_at = now();
