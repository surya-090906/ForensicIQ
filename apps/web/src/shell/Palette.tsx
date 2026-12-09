import { useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { useLocale } from '../i18n/context';
import { Dialog } from './Dialog';

export type Command = { label: string; keywords?: string; run: () => void };

export function Palette({ commands, close }: { commands: Command[]; close: () => void }) {
  const { t, locale } = useLocale();
  const [query, setQuery] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const terms = query.trim().toLocaleLowerCase(locale).split(/\s+/);
  const matches = commands.filter(({ label, keywords }) =>
    terms.every((term) => `${label} ${keywords ?? ''}`.toLocaleLowerCase(locale).includes(term)));

  function choose(command: Command) {
    close();
    command.run();
  }

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Enter' && event.target === input.current && matches[0]) {
      event.preventDefault();
      choose(matches[0]);
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('li button')];
    const current = buttons.findIndex((button) => button === event.target);
    const next = event.key === 'ArrowDown' ? buttons[current + 1] ?? buttons[0]
      : current > 0 ? buttons[current - 1] : current === 0 ? input.current : buttons.at(-1);
    event.preventDefault();
    next?.focus();
  }

  return <Dialog open onClose={close} label={t('commands')} className="palette">
    <div onKeyDown={navigate}>
      <div className="shell-heading"><h2>{t('commands')}</h2>
        <button className="secondary" onClick={close}>{t('close')}</button>
      </div>
      <label htmlFor="command-search">{t('searchCommands')}</label>
      <input ref={input} id="command-search" value={query} autoFocus
        onChange={(event) => setQuery(event.target.value)} aria-describedby="command-hint" />
      <p className="muted" id="command-hint">{t('paletteHint')}</p>
      {matches.length ? <ul>{matches.map((command) => <li key={command.label}>
        <button className="secondary" onClick={() => choose(command)}>{command.label}</button>
      </li>)}</ul> : <p role="status">{t('noMatches')}</p>}
    </div>
  </Dialog>;
}
