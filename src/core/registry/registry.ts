import { useQuery } from '@tanstack/react-query';
import type { Capability, LauncherSnapshot, RegistrySnapshot } from '../../shared/generated/ipc';
import { host, isTauri } from '../ipc/client';

export function useRegistry() {
  return useQuery({ queryKey: ['registry'], queryFn: host.registry, enabled: isTauri(), staleTime: Infinity });
}

export const toolCategoryTitles = { text: '文本', data: '数据与编码', time: '日期与时间' } as const;

function relevance(entry: Capability, word: string): number {
  const title = entry.title.toLowerCase().replace(/\s+/gu, '');
  if (title === word || entry.id === word) return 8;
  if (title.startsWith(word)) return 7;
  if (title.includes(word)) return 6;
  const keywords = entry.keywords.toLowerCase().split(' ');
  if (keywords.includes(word)) return 5;
  if (keywords.some((keyword) => keyword.startsWith(word)) || entry.route.endsWith('/' + word)) return 4;
  if (entry.description.toLowerCase().includes(word) || (entry.toolCategory && toolCategoryTitles[entry.toolCategory].includes(word))) return 3;
  if (entry.id.includes(word) || entry.route.includes(word) || keywords.some((keyword) => keyword.includes(word))) return 2;
  let offset = 0;
  for (const char of word) {
    offset = title.indexOf(char, offset) + 1;
    if (!offset) return 0;
  }
  return 1;
}

export function findCapabilities(entries: readonly Capability[], term: string, kind?: Capability['kind'], state?: LauncherSnapshot) {
  const words = term.normalize('NFKC').trim().toLowerCase().split(/\s+/u).filter(Boolean);
  const available = entries.filter((entry) => entry.available && entry.execution === 'navigate' && (!kind || entry.kind === kind));
  if (!words.length && !state) return available;
  const recent = new Map(state?.recent.map((item, index) => [item.id, { ...item, index }]));
  const favorites = state?.favorites ?? [];
  const sort = state?.preferences.sort;
  return available.flatMap((entry) => {
    const matches = words.map((word) => relevance(entry, word));
    if (matches.includes(0)) return [];
    const score = matches.reduce((sum, value) => sum + value, 0);
    const used = recent.get(entry.id);
    const favorite = favorites.indexOf(entry.id);
    const frequency = used?.count ?? 0;
    const freshness = used ? 1 / (used.index + 1) : 0;
    const bonus = favorite < 0 ? 0 : 2 + 1 / (favorite + 1);
    const weight = sort === 'frequent' ? frequency : sort === 'recent' ? freshness
      : bonus + freshness + Math.min(1, Math.log2(1 + frequency) / 6);
    return [{ entry, score, weight, freshness }];
  }).sort((first, second) => second.score - first.score || second.weight - first.weight || second.freshness - first.freshness)
    .map(({ entry }) => entry);
}

export function navigationTree(snapshot: RegistrySnapshot) {
  const pages = findCapabilities(snapshot.entries, '', 'page');
  const groups = snapshot.navigationGroups.map((group) => ({
    ...group,
    pages: pages.filter((page) => page.navigationGroup === group.id),
  })).filter((group) => group.pages.length > 0);
  return { rootPages: pages.filter((page) => page.navigationGroup === null), groups };
}
