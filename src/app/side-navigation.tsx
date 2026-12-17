import { useEffect, useRef } from 'react';
import { NavLink, useLocation } from 'react-router';
import { navigationTree } from '../core/registry/registry';
import type { RegistrySnapshot } from '../shared/generated/ipc';

type NavigationBranch = ReturnType<typeof navigationTree>['groups'][number];

const paths: Record<string, string> = {
  '/': 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  '/toolbox': 'M4 7h16q2 0 2 2v9q0 2-2 2H4q-2 0-2-2V9q0-2 2-2Z M8 7V5q0-2 2-2h4q2 0 2 2v2 M2 12h20 M9 11v3m6-3v3',
  '/plugins': 'M4 4h6a3 3 0 1 1 6 0h4v6a3 3 0 1 1 0 6v4h-6a3 3 0 1 0-6 0H4v-5a3 3 0 1 0 0-6Z',
  '/ai': 'M10 4q1.5 8 8 9-6.5 1-8 9-1.5-8-8-9 6.5-1 8-9Z M19 2v6m-3-3h6',
  '/settings': 'M3 7h4m4 0h10M3 17h10m4 0h4 M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  '/settings/appearance': 'M12 3a9 9 0 1 0 0 18c3 0 2-2 2-4s2-2 4-2c2 0 3-1 3-4 0-4-4-8-9-8Z M7 12h.2M10 8h.2M15 8h.2M17 11h.2',
  '/settings/launcher': 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Z M15 15l6 6',
  '/settings/tools': 'M3 6q0-2 2-2h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2Z M3 9h18 M7 6.5h.1',
};

function PageIcon({ route }: { route: string }) {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[route] ?? paths['/']} /></svg>;
}

function Branch({ group, activeLocation }: { group: NavigationBranch; activeLocation?: string }) {
  const disclosure = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    if (activeLocation && disclosure.current) disclosure.current.open = true;
  }, [activeLocation]);

  return <li>
    <details ref={disclosure} className="nav-branch" open>
      <summary data-active={activeLocation ? '' : undefined}>{group.title}</summary>
      <ul className="nav-pages">
        {group.pages.map((page) => <li key={page.id}>
          <NavLink end={page.route !== '/toolbox'} to={page.route}><PageIcon route={page.route} />{page.title}</NavLink>
        </li>)}
      </ul>
    </details>
  </li>;
}

export function SideNavigation({ snapshot }: { snapshot: RegistrySnapshot }) {
  const { pathname, key } = useLocation();
  const { rootPages, groups } = navigationTree(snapshot);

  return <nav aria-label="工作台导航">
    <ul className="nav-tree">
      {rootPages.map((page) => <li key={page.id}>
        <NavLink className="nav-root-page" end to={page.route}><PageIcon route={page.route} />{page.title}</NavLink>
      </li>)}
      {groups.map((group) => <Branch key={group.id} group={group}
        activeLocation={group.pages.some((page) => page.route === pathname ||
          (page.route === '/toolbox' && pathname.startsWith('/toolbox/'))) ? key : undefined} />)}
    </ul>
  </nav>;
}
