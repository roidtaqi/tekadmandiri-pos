import { buildSearchIndex, type Product } from '@tm/core';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SearchDialog } from './SearchDialog';

const products: Product[] = Array.from({ length: 30 }, (_, i) => ({
  id: `p${i}`,
  code: `kode${i}`,
  name: `Sabun Mandi ${String(i).padStart(2, '0')}`,
  stock: 1,
  isActive: true,
  units: [{ name: 'PCS', contents: 1, tiers: [{ minQty: 1, price: 1000 + i }] }],
}));

describe('cari barang dengan keyboard', () => {
  afterEach(() => vi.restoreAllMocks());

  it('scrolls the list along with the arrow keys', async () => {
    const scrolled: string[] = [];
    Element.prototype.scrollIntoView = vi.fn(function (this: Element) {
      scrolled.push(this.textContent ?? '');
    });
    const user = userEvent.setup();
    render(
      <SearchDialog
        index={buildSearchIndex(products)}
        initialQuery="sabun"
        title="Cari Barang"
        onChoose={() => undefined}
        onClose={() => undefined}
      />,
    );
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(30);
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(options[2]).toHaveAttribute('aria-selected', 'true');
    expect(scrolled.at(-1)).toBe(options[2]!.textContent);
    await user.keyboard('{PageDown}');
    expect(options[7]).toHaveAttribute('aria-selected', 'true');
    expect(scrolled.at(-1)).toBe(options[7]!.textContent);
  });
});
