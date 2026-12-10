import type { KeyboardEvent, MouseEvent } from 'react';
import { useLocale } from '../i18n/context';
import { href } from './routes';
import type { Page, ShellPage } from './routes';
import { Icon } from './Icon';
import { ProductMark } from './BrandMarks';

import { navigationGroups } from './navGroups';
import type { NavigationRole } from './navGroups';

export function Navigation({ page, caseId, role, collapsed = false, onToggle, onNavigate }: {
  page: Page; caseId?: string; role: NavigationRole; collapsed?: boolean; onToggle: () => void; onNavigate?: () => void;
}) {
  const { t } = useLocale();
  const toggle = onNavigate ? 'close' : collapsed ? 'expand' : 'collapse';

  function keys(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape') {
      if (!onNavigate && !collapsed) onToggle();
      event.currentTarget.querySelector('button')?.focus();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
    const links = [...event.currentTarget.querySelectorAll<HTMLAnchorElement>('a')];
    const index = links.findIndex((link) => link === event.target);
    if (index < 0) return;
    event.preventDefault();
    const step = ['ArrowDown', 'ArrowRight'].includes(event.key) ? 1 : -1;
    links[event.key === 'Home' ? 0 : event.key === 'End' ? links.length - 1
      : (index + step + links.length) % links.length]?.focus();
  }

  function link(item: ShellPage) {
    return <a href={href(item, caseId)} aria-current={page === item ? 'page'
      : page === 'victimDetail' && item === 'victimList' ? 'location' : undefined}
      title={collapsed ? t(item) : undefined} aria-label={collapsed ? t(item) : undefined}
      onClick={(event: MouseEvent) => { if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) onNavigate?.(); }}>
      <Icon name={item} /><span>{t(item)}</span>
    </a>;
  }

  return <nav className={collapsed ? 'shell-nav is-collapsed' : 'shell-nav'} aria-label={t('navigation')} onKeyDown={keys}>
    <div className="rail-head">
      <strong className="wordmark rail-brand"><ProductMark /><span>ForensicIQ</span></strong>
      <button type="button" className="ghost icon-control" aria-label={t(toggle)} title={t(toggle)}
        aria-expanded={onNavigate ? undefined : !collapsed} onClick={onToggle}>
        <Icon name={onNavigate ? 'close' : 'collapse'} />
      </button>
    </div>
    {role !== 'victim' && link('home')}
    {navigationGroups(role).map(([group, items]) => <div className="nav-group" key={group}>
      <h2>{t(group)}</h2>
      <ul aria-label={t(group)}>{items.map((item) => <li key={item}>{link(item)}</li>)}</ul>
    </div>)}
  </nav>;
}
