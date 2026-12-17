import type { CardId, CardLayout, OverviewCards } from '../shared/generated/ipc';

export const cardMeta = {
  cpu: { title: '处理器', icon: 'M7 4h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3ZM9 9h6v6H9zM9 2v2m6-2v2M9 20v2m6-2v2M2 9h2m-2 6h2m16-6h2m-2 6h2' },
  memory: { title: '内存', icon: 'M3 6h18v11H3zM6 9v4m4-4v4m4-4v4m4-4v4M6 17v2m4-2v2m4-2v2m4-2v2' },
  storage: { title: '磁盘', icon: 'M2 14l3-9h14l3 9v5H2zM2 14h20m-16 2.5h.2m3 0h.2' },
  network: { title: '网络', icon: 'M6.5 19V5m-4 4 4-4 4 4M17.5 5v14m-4-4 4 4 4-4' },
  gpu: { title: '显卡', icon: 'M2 5h20v13H2zM6 18v2h9v-2M15 9h3m-3 4h3M12 11.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Z' },
  device: { title: '设备与系统', icon: 'M4 4h16a2 2 0 0 1 2 2v10H2V6a2 2 0 0 1 2-2ZM12 16v4m-5 0h10' },
} satisfies Record<CardId, { title: string; icon: string }>;

export const fallbackLayout: OverviewCards = {
  intervalSeconds: 5,
  items: (Object.keys(cardMeta) as CardId[]).map((id) => ({
    id, size: id === 'gpu' || id === 'device' ? 'medium' : 'small', visible: true,
  })),
};

export function moveCard(items: CardLayout[], source: number, target: number) {
  if (source === target || Math.min(source, target) < 0 || Math.max(source, target) >= items.length) return items;
  const result = [...items];
  const [moved] = result.splice(source, 1);
  result.splice(target, 0, moved);
  return result;
}
