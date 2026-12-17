import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useRef, type PointerEvent, type ReactNode } from 'react';
import { host, isTauri } from './ipc/client';

const key = ['launcher'] as const;

function useLauncherStore() {
  const client = useQueryClient();
  const query = useQuery({ queryKey: key, queryFn: host.launcher, enabled: isTauri() });
  const change = useMutation({
    mutationFn: host.changeLauncher,
    onSettled: () => client.invalidateQueries({ queryKey: key }),
  });
  useEffect(() => {
    if (!isTauri()) return;
    const refresh = () => { void client.invalidateQueries({ queryKey: key }); };
    const listener = host.onLauncher(refresh);
    void listener.then(refresh).catch(() => undefined);
    return () => { void listener.then((stop) => stop()).catch(() => undefined); };
  }, [client]);
  return { state: query.data, change: change.mutate, pending: change.isPending,
    error: change.error?.message ?? query.error?.message };
}

const LauncherContext = createContext<ReturnType<typeof useLauncherStore> | null>(null);

export function LauncherProvider({ children }: { children: ReactNode }) {
  const store = useLauncherStore();
  return <LauncherContext.Provider value={store}>{children}</LauncherContext.Provider>;
}

export function useLauncher() {
  const store = useContext(LauncherContext);
  if (!store) throw new Error('LauncherProvider is required');
  return store;
}

export function useCardDrag(onError: (message: string) => void) {
  const pointer = useRef<{ left: number; top: number } | null>(null);

  function move(horizontal: number, vertical: number) {
    if (!horizontal && !vertical) return;
    void host.cardAction({ move: { horizontal, vertical } }).catch((problem: Error) => onError(problem.message));
  }

  function position(event: PointerEvent<HTMLElement>) {
    return { left: Math.round(event.screenX * window.devicePixelRatio), top: Math.round(event.screenY * window.devicePixelRatio) };
  }

  function start(event: PointerEvent<HTMLElement>) {
    if (event.button !== 0 || !event.isPrimary || !isTauri()) return;
    if (!event.currentTarget.matches('button')) {
      if ((event.target as Element).closest('button, input')) return;
      event.preventDefault();
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    pointer.current = position(event);
  }

  function drag(event: PointerEvent<HTMLElement>) {
    if (!pointer.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const next = position(event);
    move(next.left - pointer.current.left, next.top - pointer.current.top);
    pointer.current = next;
  }

  return { move, dragProps: { onPointerDown: start, onPointerMove: drag, onPointerUp: drag,
    onLostPointerCapture: () => { pointer.current = null; } } };
}

export function FavoriteButton({ id, title, unavailable = false }: { id: string; title: string; unavailable?: boolean }) {
  const { state, pending, change } = useLauncher();
  const saved = state?.favorites.includes(id) ?? false;
  const label = `${saved ? '取消收藏' : '收藏'}${title}`;
  return <button className="favorite-button" type="button" disabled={pending || !state || (!saved && unavailable)}
    aria-label={label} title={label} aria-pressed={saved} onClick={() => change({ action: 'favorite', id, saved: !saved })}>
    <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" stroke="currentColor" fill={saved ? 'currentColor' : 'none'} strokeWidth="1.8" strokeLinejoin="round">
      <path d="m12 2 3.1 6.4 7.1 1-5.1 5 1.2 7L12 18l-6.3 3.4 1.2-7-5.1-5 7.1-1Z" />
    </svg>
  </button>;
}
