import type { Pool } from 'pg';

export interface Product {
  productId: number;
  sku: string;
  name: string;
  priceCents: number;
  available: number;
}

export interface CatalogRepository {
  listProducts(): Promise<Product[]>;
}

export function createPgCatalogRepository(pool: Pool): CatalogRepository {
  return {
    async listProducts() {
      const { rows } = await pool.query<Product>(`
        SELECT p.id                     AS "productId",
               p.sku                    AS "sku",
               p.name                   AS "name",
               p.price_cents            AS "priceCents",
               COALESCE(s.available, 0) AS "available"
          FROM products p
          LEFT JOIN stock s ON s.product_id = p.id
         ORDER BY lower(p.name), p.id`);
      return rows;
    },
  };
}
