-- Checkout: pedidos, itens e outbox.
-- O pedido, os itens, a baixa de estoque e a linha da outbox são gravados na mesma transação.

-- idempotency_key é UNIQUE: requests simultâneos com a mesma chave geram um único pedido
-- (INSERT ... ON CONFLICT DO NOTHING). request_hash é o SHA-256 da forma canônica do body.
CREATE TABLE orders (
  id               INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  idempotency_key  TEXT NOT NULL UNIQUE,
  request_hash     TEXT NOT NULL,
  status           TEXT NOT NULL CHECK (status IN ('PAGO', 'FATURADO')),
  total_cents      INTEGER NOT NULL DEFAULT 0 CHECK (total_cents >= 0),
  correlation_id   TEXT NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- unit_price_cents é o preço do produto no momento da compra (snapshot).
CREATE TABLE order_items (
  order_id          INTEGER NOT NULL REFERENCES orders (id),
  product_id        INTEGER NOT NULL REFERENCES products (id),
  quantity          INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_cents  INTEGER NOT NULL CHECK (unit_price_cents >= 0),
  PRIMARY KEY (order_id, product_id)
);

-- Eventos a enviar ao ERP. O worker (Fase 3) lê as linhas PENDENTE com next_attempt_at vencido
-- usando FOR UPDATE SKIP LOCKED; após esgotar as tentativas, a linha vai para DLQ.
-- traceparent é preenchido a partir da Fase 4.
CREATE TABLE outbox (
  id               INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id         INTEGER NOT NULL REFERENCES orders (id),
  event_type       TEXT NOT NULL,
  payload          JSONB NOT NULL,
  status           TEXT NOT NULL DEFAULT 'PENDENTE'
                   CHECK (status IN ('PENDENTE', 'PROCESSADO', 'DLQ')),
  attempts         INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_error       TEXT,
  correlation_id   TEXT NOT NULL,
  traceparent      TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at     TIMESTAMPTZ
);

CREATE INDEX outbox_pending_idx ON outbox (next_attempt_at) WHERE status = 'PENDENTE';
