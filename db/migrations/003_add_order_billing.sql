-- Faturamento (Fase 3): o pedido guarda o próprio estado de envio ao ERP, porque a outbox pode
-- ser limpa. O worker atualiza estas colunas na mesma transação da linha da outbox.
-- invoice_id: nota devolvida pelo ERP (preenchida quando o pedido vai para FATURADO).
-- attempts: chamadas feitas ao ERP para este pedido (inclui a que deu certo).
-- last_error: última falha, no formato "<CODIGO>: <mensagem>" (ex.: "ERP_TIMEOUT: ...").

ALTER TABLE orders
  ADD COLUMN invoice_id  TEXT,
  ADD COLUMN attempts    INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  ADD COLUMN last_error  TEXT;
