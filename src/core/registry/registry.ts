import { useQuery } from '@tanstack/react-query';
import type { Capability } from '../../shared/generated/ipc';
import { host, isTauri } from '../ipc/client';

export function useRegistry() {
  return useQuery({ queryKey: ['registry'], queryFn: host.registry, enabled: isTauri(), staleTime: Infinity });
}

export function findPages(pages: readonly Capability[], term: string) {
  const words = term.trim().toLowerCase().split(/\s+/u);
  return pages.filter((page) => page.available && page.kind === 'page' &&
    words.every((word) => [page.id, page.route, page.title, page.description]
      .some((field) => field.toLowerCase().includes(word))));
}
