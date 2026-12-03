-- Catálogo: produtos (capas de celular) e estoque disponível.
-- id é a chave primária (identity, gerada por sequence); sku é único, no formato
-- CASE-<MODELO>-<COR> (ex.: CASE-IP15-BLK).

CREATE TABLE products (
  id           INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sku          TEXT NOT NULL UNIQUE CHECK (sku ~ '^[A-Z0-9-]+$'),
  name         TEXT NOT NULL,
  price_cents  INTEGER NOT NULL CHECK (price_cents >= 0),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE stock (
  product_id   INTEGER PRIMARY KEY REFERENCES products (id),
  available    INTEGER NOT NULL CHECK (available >= 0),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
