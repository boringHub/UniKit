import { expect, it } from 'vitest';
import { fallbackLayout, moveCard } from './overview-layout';

it('moves a card with its own size and visibility without modifying the saved order', () => {
  const items = fallbackLayout.items.map((item) => ({ ...item, visible: item.id !== 'gpu' }));
  const moved = moveCard(items, 4, 0);
  expect(moved[0]).toEqual({ id: 'gpu', size: 'medium', visible: false });
  expect(items[0].id).toBe('cpu');
  expect(moveCard(moved, 0, 4)).toEqual(items);
  expect(moveCard(items, 0, -1)).toBe(items);
  expect(moveCard(items, 5, 6)).toBe(items);
});
