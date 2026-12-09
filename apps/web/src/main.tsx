import { StrictMode, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { listCases, normalizeToken } from './api';
import { Locale, localeTools, useLocale } from './i18n/context';
import { isLanguage, languages, translator } from './i18n/messages';
import { Dialog } from './shell/Dialog';
import { Icon } from './shell/Icon';
import { Navigation, pages } from './shell/Navigation';
import { Palette } from './shell/Palette';
import { clearPreferences, preferenceKeys, readPreference, readSidebar, saveSidebar, writePreference } from './shell/preferences';
import { casePages, href, parseHash, searchHref } from './shell/routes';
import type { Page } from './shell/routes';
import { useLoad } from './ui';
import { Assistant } from './views/Assistant';
import { AuditView } from './views/Audit';
import { PlaybooksView } from './views/Playbooks';
import { SettingsView, themes } from './views/Settings';
import type { Preferences } from './views/Settings';
import { Cases } from './views/Cases';
import { Dashboard } from './views/Dashboard';
import { GapsView } from './views/Gaps';
import { EvidenceSource, EvidenceView } from './views/Evidence';
import { HandoverView } from './views/Handover';
import { ManifestView } from './views/Manifest';
import { CaseInvestigation } from './views/Investigation';
import type { DemoRole } from './views/Investigation';
import { TasksView } from './views/Tasks';
import { RequestsView } from './views/Requests';
import { SearchView } from './views/Search';
import './styles.css';
import './shell/shell.css';

const english = translator('en');
const defaults: Preferences = { language: 'en', theme: 'system', voice: true, speech: '' };

function App() {
  const [preferences, setPreferences] = useState<Preferences>(() => {
    const language = readPreference(preferenceKeys.language);
    const theme = readPreference(preferenceKeys.theme);
    const speech = readPreference(preferenceKeys.speech);
    return {
      language: isLanguage(language) ? language : defaults.language,
      theme: theme === 'light' || theme === 'dark' ? theme : defaults.theme,
      voice: readPreference(preferenceKeys.voice) !== 'false',
      speech: isLanguage(speech) ? speech : defaults.speech,
    };
  });
  const { language, theme } = preferences;
  const locale = useMemo(() => localeTools(language), [language]);
  useEffect(() => {
    document.documentElement.lang = languages[language].locale;
  }, [language]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  function changePreference<K extends keyof Preferences>(key: K, value: Preferences[K]) {
    setPreferences((current) => ({ ...current, [key]: value }));
    writePreference(preferenceKeys[key], String(value));
  }

  return <Locale.Provider value={locale}>
    <Shell preferences={preferences} changePreference={changePreference} resetPreferences={() => setPreferences(defaults)} />
  </Locale.Provider>;
}

function Shell({ preferences, changePreference, resetPreferences }: {
  preferences: Preferences;
  changePreference: <K extends keyof Preferences>(key: K, value: Preferences[K]) => void;
  resetPreferences: () => void;
}) {
  const { language, theme, voice, speech } = preferences;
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
  const [searchVersion, setSearchVersion] = useState(0);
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
    changePreference('theme', themes[(themes.indexOf(theme) + 1) % themes.length]);
  }

  function openAssistant(dictate = false) {
    if (!assistantRoute) setAssistant(true);
    if (dictate && voice) setVoiceRequest((request) => request + 1);
  }

  const commands = [
    ...pages.map((page) => ({ label: t(page), keywords: `${english(page)} ${page}`, run: () => go(page) })),
    { label: t(theme), keywords: english('theme'), run: cycleTheme },
    ...(voice ? [{ label: t('voice'), keywords: english('voice'), run: () => openAssistant(true) }] : []),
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
        {caseId && <form className="top-search" role="search" aria-label={t('search')} onSubmit={(event) => {
          event.preventDefault();
          const query = String(new FormData(event.currentTarget).get('q') ?? '').trim();
          if (!query) return;
          const target = searchHref(caseId, query);
          if (window.location.hash === target) setSearchVersion((version) => version + 1);
          else window.location.hash = target;
        }}>
          <input type="search" name="q" aria-label={t('searchEvidence')} placeholder={t('searchEvidence')}
            autoComplete="off" spellCheck={false} required />
          <button className="secondary icon-control" aria-label={t('search')}><Icon name="search" /></button>
        </form>}
        <div className="top-controls">
          <span className="connection" role="status">{!token ? t('disconnected')
            : cases.status === 'loading' ? t('connecting') : cases.status === 'ready'
              ? `${t('connected')} · ${t(role || 'roleUnknown')}` : t('disconnected')}</span>
          <select aria-label={t('language')} title={t('language')} value={language} onChange={(event) => {
            if (isLanguage(event.target.value)) changePreference('language', event.target.value);
          }}>
            {Object.entries(languages).map(([value, entry]) =>
              <option key={value} value={value} lang={value}>{entry.name}</option>)}
          </select>
          <button className="secondary theme-control" aria-label={`${t('theme')} · ${t(theme)}`}
            onClick={cycleTheme}>{t(theme)}</button>
          {voice && <button className="secondary icon-control" title={t('voice')} aria-label={t('voice')}
            onClick={() => openAssistant(true)}><Icon name="voice" /></button>}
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
        {route.page === 'settings' && <SettingsView preferences={preferences} onChange={changePreference} onClear={() => {
          if (!clearPreferences()) return false;
          resetPreferences();
          setCollapsed(false);
          return true;
        }} />}
        {route.page === 'playbooks' && <PlaybooksView />}
        {casePage === 'audit' && token && caseId && <AuditView key={caseId} token={token} caseId={caseId} />}
        {casePage === 'manifest' && token && caseId && <ManifestView key={caseId} token={token} caseId={caseId} />}
        {casePage === 'tasks' && token && caseId && <TasksView key={caseId} token={token} caseId={caseId} />}
        {casePage === 'requests' && token && caseId && <RequestsView key={caseId} token={token} caseId={caseId}
          role={role} setRole={setRole} />}
        {casePage === 'handover' && token && caseId && <HandoverView key={caseId} token={token} caseId={caseId} />}
        {casePage === 'gaps' && token && caseId && <GapsView key={caseId} token={token} caseId={caseId} />}
        {casePage === 'search' && token && (caseId
          ? <SearchView key={JSON.stringify([caseId, route.query, searchVersion])} token={token} caseId={caseId}
            initialQuery={route.query} />
          : pickCase)}
        {casePage === 'evidence' && token && caseId && (route.evidenceId
          ? <EvidenceSource key={`${caseId}/${route.evidenceId}`} token={token} caseId={caseId}
            evidenceId={route.evidenceId} observationId={route.observationId} />
          : <EvidenceView key={caseId} token={token} caseId={caseId} role={role} setRole={setRole} />)}
        {token && caseId && <CaseInvestigation key={caseId} token={token} caseId={caseId}
          page={casePage} subjectId={route.subjectId} role={role} setRole={setRole} />}
        <Dialog open={assistantRoute || assistant} inline={assistantRoute} label={t('assistant')}
          className={assistantRoute ? 'assistant-page' : 'assistant-drawer'} onClose={() => setAssistant(false)}>
          <Assistant key={`${Boolean(token)}:${caseId ?? ''}`} token={token} caseId={caseId}
            visible={assistantRoute || assistant} docked={!assistantRoute} voiceRequest={voiceRequest}
            voiceEnabled={voice} speechLocale={languages[speech || language].locale}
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
