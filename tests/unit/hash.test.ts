import { describe, expect, it } from 'vitest';
import { canonicalItems, hashCheckoutRequest } from '../../src/modules/checkout/hash.js';

describe('hashCheckoutRequest', () => {
  const base = [
    { productId: 3, quantity: 1 },
    { productId: 1, quantity: 2 },
  ];

  it('é um SHA-256 em hexadecimal', () => {
    expect(hashCheckoutRequest(base)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('não muda com a ordem dos itens', () => {
    expect(hashCheckoutRequest([...base].reverse())).toBe(hashCheckoutRequest(base));
  });

  it('não muda com a ordem das chaves nem com campos desconhecidos', () => {
    const reordered = [
      { quantity: 1, productId: 3, extra: 'x' },
      { quantity: 2, productId: 1 },
    ];
    expect(hashCheckoutRequest(reordered)).toBe(hashCheckoutRequest(base));
  });

  it('muda quando muda a quantidade', () => {
    const other = [
      { productId: 3, quantity: 2 },
      { productId: 1, quantity: 2 },
    ];
    expect(hashCheckoutRequest(other)).not.toBe(hashCheckoutRequest(base));
  });

  it('muda quando muda o produto', () => {
    const other = [
      { productId: 4, quantity: 1 },
      { productId: 1, quantity: 2 },
    ];
    expect(hashCheckoutRequest(other)).not.toBe(hashCheckoutRequest(base));
  });

  it('muda quando um item é adicionado', () => {
    expect(hashCheckoutRequest([...base, { productId: 5, quantity: 1 }])).not.toBe(
      hashCheckoutRequest(base),
    );
  });
});

describe('canonicalItems', () => {
  it('ordena por productId e mantém só productId e quantity', () => {
    expect(
      canonicalItems([
        { productId: 9, quantity: 1, extra: true } as never,
        { productId: 2, quantity: 5 },
      ]),
    ).toEqual([
      { productId: 2, quantity: 5 },
      { productId: 9, quantity: 1 },
    ]);
  });
});
