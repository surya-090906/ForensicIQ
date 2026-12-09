import { StrictMode, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { listCases, normalizeToken } from './api';
import { Locale, localeTools, useLocale } from './i18n/context';
import { isLanguage, languages, translator } from './i18n/messages';
import type { Language } from './i18n/messages';
import { Dialog } from './shell/Dialog';
import { Icon } from './shell/Icon';
import { Navigation, pages } from './shell/Navigation';
import { Palette } from './shell/Palette';
import { readPreference, readSidebar, saveSidebar, writePreference } from './shell/preferences';
import { casePages, href, parseHash } from './shell/routes';
import type { Page } from './shell/routes';
import { useLoad } from './ui';
import { Assistant } from './views/Assistant';
import { Cases } from './views/Cases';
import { Dashboard } from './views/Dashboard';
import { EvidenceSource, EvidenceView } from './views/Evidence';
import { CaseInvestigation } from './views/Investigation';
import type { DemoRole } from './views/Investigation';
import './styles.css';
import './shell/shell.css';

const themes = ['system', 'light', 'dark'] as const;
type Theme = typeof themes[number];
const english = translator('en');

function App() {
  const [language, setLanguage] = useState<Language>(() => {
    const value = readPreference('forensiciq.language');
    return isLanguage(value) ? value : 'en';
  });
  const [theme, setTheme] = useState<Theme>(() => {
    const value = readPreference('forensiciq.theme');
    return value === 'light' || value === 'dark' ? value : 'system';
  });
  const locale = useMemo(() => localeTools(language), [language]);
  useEffect(() => {
    document.documentElement.lang = languages[language].locale;
    writePreference('forensiciq.language', language);
  }, [language]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    writePreference('forensiciq.theme', theme);
  }, [theme]);

  return <Locale.Provider value={locale}>
    <Shell language={language} setLanguage={setLanguage} theme={theme} setTheme={setTheme} />
  </Locale.Provider>;
}

function Shell({ language, setLanguage, theme, setTheme }: {
  language: Language; setLanguage: (language: Language) => void; theme: Theme; setTheme: (theme: Theme) => void;
}) {
  const { t } = useLocale();
  const [token, setToken] = useState('');
  const [role, setRole] = useState<DemoRole>('');
  const [hash, setHash] = useState(() => window.location.hash);
  const [lastCase, setLastCase] = useState<string>();
  const [collapsed, setCollapsed] = useState(() => readSidebar());
  const [drawer, setDrawer] = useState(false);
  const [palette, setPalette] = useState(false);
  const [assistant, setAssistant] = useState(false);
  const [voiceRequest, setVoiceRequest] = useState(0);
  const [reload, setReload] = useState(0);
  const content = useRef<HTMLElement>(null);
  const route = parseHash(hash);
  const caseId = token ? route.caseId ?? lastCase : undefined;
  const casePage = casePages.find((page) => page === route.page);
  const cases = useLoad((signal) => token ? listCases(token, signal) : Promise.resolve([]), [token, reload]);
  const selected = cases.status === 'ready' ? cases.value.find((record) => record.id === caseId) : undefined;
  const assistantRoute = route.page === 'assistant';

  useEffect(() => {
    const onHash = () => {
      setHash(window.location.hash);
      setDrawer(false);
      setAssistant(false);
    };
    const onKeys = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        if (event.repeat) return;
        setAssistant(false);
        setDrawer(false);
        setPalette((open) => !open);
      }
    };
    const mobile = window.matchMedia('(width < 800px)');
    const onResize = () => { if (!mobile.matches) setDrawer(false); };
    window.addEventListener('hashchange', onHash);
    window.addEventListener('keydown', onKeys);
    mobile.addEventListener('change', onResize);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('keydown', onKeys);
      mobile.removeEventListener('change', onResize);
    };
  }, []);

  useEffect(() => {
    if (token && route.caseId) setLastCase(route.caseId);
  }, [token, route.caseId]);

  const previousHash = useRef(hash);
  useEffect(() => {
    if (previousHash.current !== hash) content.current?.focus();
    previousHash.current = hash;
  }, [hash]);

  function toggleNav() {
    setCollapsed(!collapsed);
    saveSidebar(!collapsed);
  }

  function disconnect() {
    setToken('');
    setRole('');
    setLastCase(undefined);
    setAssistant(false);
    setVoiceRequest(0);
  }

  function go(page: Page) {
    window.location.hash = href(page, caseId);
  }

  function cycleTheme() {
    setTheme(themes[(themes.indexOf(theme) + 1) % themes.length]);
  }

  function openAssistant(dictate = false) {
    if (!assistantRoute) setAssistant(true);
    if (dictate) setVoiceRequest((request) => request + 1);
  }

  const commands = [
    ...pages.map((page) => ({ label: t(page), keywords: `${english(page)} ${page}`, run: () => go(page) })),
    { label: t(theme), keywords: english('theme'), run: cycleTheme },
    { label: t('voice'), keywords: english('voice'), run: () => openAssistant(true) },
    ...(token ? [{ label: t('disconnect'), keywords: english('disconnect'), run: disconnect }] : []),
  ];
  const pickCase = <p><a href={href('cases')}>{t('pickCase')}</a></p>;

  return <div className={collapsed ? 'app-shell rail-collapsed' : 'app-shell'}>
    <a className="skip-link" href="#main-content" onClick={(event) => {
      event.preventDefault();
      content.current?.focus();
      content.current?.scrollIntoView();
    }}>{t('skip')}</a>
    <aside className="desktop-rail">
      <Navigation page={route.page} caseId={caseId} collapsed={collapsed} onToggle={toggleNav} />
    </aside>
    {drawer && <Dialog open onClose={() => setDrawer(false)} label={t('navigation')} className="nav-drawer">
      <Navigation page={route.page} caseId={caseId} onToggle={() => setDrawer(false)} onNavigate={() => setDrawer(false)} />
    </Dialog>}
    <div className="shell-body">
      <header className="shell-topbar">
        <button className="secondary icon-control mobile-menu" aria-label={t('navigation')} aria-expanded={drawer}
          onClick={() => setDrawer(true)}><Icon name="menu" /></button>
        <a className="wordmark mobile-brand" href={href('home')}>ForensicIQ</a>
        <div className="breadcrumb">
          {selected && <><a href={href('cases', caseId)}>{selected.title}</a><span aria-hidden="true"> / </span></>}
          <span>{t(route.page)}</span>
        </div>
        <div className="top-controls">
          <span className="connection" role="status">{!token ? t('disconnected')
            : cases.status === 'loading' ? t('connecting') : cases.status === 'ready'
              ? `${t('connected')} · ${t(role || 'roleUnknown')}` : t('disconnected')}</span>
          <select aria-label={t('language')} title={t('language')} value={language} onChange={(event) => {
            if (isLanguage(event.target.value)) setLanguage(event.target.value);
          }}>
            {Object.entries(languages).map(([value, entry]) =>
              <option key={value} value={value} lang={value}>{entry.name}</option>)}
          </select>
          <button className="secondary theme-control" aria-label={`${t('theme')} · ${t(theme)}`}
            onClick={cycleTheme}>{t(theme)}</button>
          <button className="secondary icon-control" title={t('voice')} aria-label={t('voice')}
            onClick={() => openAssistant(true)}><Icon name="voice" /></button>
          <button className="secondary icon-control" title={t('commands')} aria-label={t('commands')}
            aria-keyshortcuts="Control+k Meta+k" onClick={() => setPalette(true)}><Icon name="search" /></button>
          {token && <button className="secondary" onClick={disconnect}>{t('disconnect')}</button>}
        </div>
      </header>
      <main id="main-content" tabIndex={-1} ref={content}>
        {!assistantRoute && <h1>{t(route.page)}</h1>}
        {!token && route.page !== 'assistant' && route.page !== 'settings' && route.page !== 'playbooks'
          && <Connect onConnect={setToken} />}
        {token && route.page !== 'cases' && cases.status === 'error' &&
          <p role="alert"><a href={href('cases')}>{t('failed')} {t('cases')}</a></p>}
        {route.page === 'cases' && token && <Cases token={token} cases={cases} selection={caseId}
          refresh={() => setReload((version) => version + 1)} onDisconnect={disconnect}
          onSelect={(id) => { setLastCase(id); window.location.hash = href('cases', id); }} />}
        {route.page === 'home' && token && (caseId ? <Dashboard key={caseId} token={token} caseId={caseId} /> : pickCase)}
        {route.page === 'settings' && <section className="panel settings-panel">
          <div className="field"><label htmlFor="settings-theme">{t('theme')}</label>
            <select id="settings-theme" value={theme} onChange={(event) => {
              const selected = themes.find((item) => item === event.target.value);
              if (selected) setTheme(selected);
            }}>{themes.map((item) => <option key={item} value={item}>{t(item)}</option>)}</select>
          </div>
        </section>}
        {route.page === 'playbooks' && <section className="panel">
          <ol className="playbook-list">
            <li><a href={href('evidence', caseId)}>{t('playbookIntake')}</a></li>
            <li><a href={href('claims', caseId)}>{t('playbookReview')}</a></li>
          </ol>
        </section>}
        {casePage === 'evidence' && token && caseId && (route.evidenceId
          ? <EvidenceSource key={`${caseId}/${route.evidenceId}`} token={token} caseId={caseId}
            evidenceId={route.evidenceId} observationId={route.observationId} />
          : <EvidenceView key={caseId} token={token} caseId={caseId} />)}
        {token && caseId && <CaseInvestigation key={caseId} token={token} caseId={caseId}
          page={casePage} role={role} setRole={setRole} />}
        <Dialog open={assistantRoute || assistant} inline={assistantRoute} label={t('assistant')}
          className={assistantRoute ? 'assistant-page' : 'assistant-drawer'} onClose={() => setAssistant(false)}>
          <Assistant key={`${Boolean(token)}:${caseId ?? ''}`} token={token} caseId={caseId}
            visible={assistantRoute || assistant} docked={!assistantRoute} voiceRequest={voiceRequest}
            onClose={() => setAssistant(false)} onNavigate={go} />
        </Dialog>
      </main>
      {!assistantRoute && <button type="button" className="ask-fab" onClick={() => openAssistant()}>
        <Icon name="assistant" />{t('assistant')}
      </button>}
    </div>
    {palette && <Palette commands={commands} close={() => setPalette(false)} />}
  </div>;
}

function Connect({ onConnect }: { onConnect: (token: string) => void }) {
  const { t } = useLocale();
  const [invalid, setInvalid] = useState(false);
  function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    try {
      onConnect(normalizeToken(String(new FormData(form).get('token') ?? '')));
    } catch {
      setInvalid(true);
      form.querySelector('input')?.focus();
    }
  }

  return <section className="panel connect-panel" aria-labelledby="connect-heading">
    <h2 id="connect-heading">{t('demo')}</h2>
    <p className="muted" id="token-help">{t('tokenHelp')}</p>
    <form onSubmit={connect} noValidate>
      <div className="field">
        <label htmlFor="token">{t('token')}</label>
        <input id="token" name="token" type="password" autoComplete="off" spellCheck={false} required
          aria-invalid={invalid} aria-describedby={invalid ? 'token-help token-error' : 'token-help'}
          onChange={() => setInvalid(false)} />
        {invalid && <p className="field-error" id="token-error" role="alert">{t('tokenInvalid')}</p>}
      </div>
      <button type="submit">{t('connect')}</button>
    </form>
  </section>;
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
