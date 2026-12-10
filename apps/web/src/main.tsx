import { lazy, StrictMode, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiError, getDemoSession, listCases, normalizeToken } from './api';
import type { DemoSession } from './api';
import { DemoRunner } from './demo/DemoRunner';
import type { DemoCase } from './demo/DemoRunner';
import { DemoTour } from './demo/DemoTour';
import { Locale, localeTools, useLocale } from './i18n/context';
import { isLanguage, languages, translator } from './i18n/messages';
import { usePublicLocale } from './i18n/publicMessages';
import { Dialog } from './shell/Dialog';
import { AssistantMark, ProductMark } from './shell/BrandMarks';
import { Icon } from './shell/Icon';
import { Navigation } from './shell/Navigation';
import { navigationPages } from './shell/navGroups';
import { Palette } from './shell/Palette';
import { clearPreferences, preferenceKeys, readPreference, readSidebar, saveSidebar, themes, writePreference } from './shell/preferences';
import type { Preferences } from './shell/preferences';
import { casePages, globalSearchHref, href, isPublicPage, parseHash, sourceHref, whatIfHref } from './shell/routes';
import type { Page, Route, ShellPage } from './shell/routes';
import { ErrorState, LoadingSkeleton, useLoad } from './ui';
import { useVisiblePoll } from './useVisiblePoll';
import './styles.css';
import './shell/shell.css';
import './demo/demo.css';

const Welcome = lazy(() => import('./landing/Welcome'));
const Auth = lazy(() => import('./landing/Auth'));
const Assistant = lazy(() => import('./views/Assistant').then((module) => ({ default: module.Assistant })));
const AuditView = lazy(() => import('./views/Audit').then((module) => ({ default: module.AuditView })));
const AuthenticityView = lazy(() => import('./views/Authenticity').then((module) => ({ default: module.AuthenticityView })));
const PlaybooksView = lazy(() => import('./views/Playbooks').then((module) => ({ default: module.PlaybooksView })));
const SettingsView = lazy(() => import('./views/Settings').then((module) => ({ default: module.SettingsView })));
const Cases = lazy(() => import('./views/Cases').then((module) => ({ default: module.Cases })));
const Dashboard = lazy(() => import('./views/Dashboard').then((module) => ({ default: module.Dashboard })));
const GapsView = lazy(() => import('./views/Gaps').then((module) => ({ default: module.GapsView })));
const WhatIfView = lazy(() => import('./views/WhatIf').then((module) => ({ default: module.WhatIfView })));
const EvidenceSource = lazy(() => import('./views/Evidence').then((module) => ({ default: module.EvidenceSource })));
const EvidenceView = lazy(() => import('./views/Evidence').then((module) => ({ default: module.EvidenceView })));
const HandoverView = lazy(() => import('./views/Handover').then((module) => ({ default: module.HandoverView })));
const ManifestView = lazy(() => import('./views/Manifest').then((module) => ({ default: module.ManifestView })));
const CaseInvestigation = lazy(() => import('./views/Investigation').then((module) => ({ default: module.CaseInvestigation })));
const TasksView = lazy(() => import('./views/Tasks').then((module) => ({ default: module.TasksView })));
const RequestsView = lazy(() => import('./views/Requests').then((module) => ({ default: module.RequestsView })));
const SearchView = lazy(() => import('./views/Search').then((module) => ({ default: module.SearchView })));
const GlobalSearch = lazy(() => import('./views/GlobalSearch'));
const Imports = lazy(() => import('./views/Imports'));

const english = translator('en');
const defaults: Preferences = { language: 'en', theme: 'light', voice: true, speech: '' };

function App() {
  const [preferences, setPreferences] = useState<Preferences>(() => {
    const language = readPreference(preferenceKeys.language);
    // Previous versions only wrote the theme when the user chose one.
    const storedTheme = readPreference(preferenceKeys.theme);
    const theme = themes.find((option) => option === storedTheme) ?? defaults.theme;
    const speech = readPreference(preferenceKeys.speech);
    return {
      language: isLanguage(language) ? language : defaults.language,
      theme,
      voice: readPreference(preferenceKeys.voice) !== 'false',
      speech: isLanguage(speech) ? speech : defaults.speech,
    };
  });
  const [hash, setHash] = useState(() => window.location.hash);
  const [credential, setCredential] = useState('');
  const [demo, setDemo] = useState<DemoSession>();
  const [demoMode, setDemoMode] = useState<boolean>();
  const [playDemo, setPlayDemo] = useState(false);
  useEffect(() => {
    const onHash = () => {
      if (!window.location.hash) window.history.replaceState(window.history.state, '', href('welcome'));
      setHash(window.location.hash);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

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

  const requestedRoute = parseHash(hash);
  const { page } = requestedRoute;
  return <Locale.Provider value={locale}>
    {page === 'auto' ? <AutoConnect onDemoMode={setDemoMode} onConnect={(session, caseId) => {
      setDemo(session);
      setCredential(session.investigator_token);
      window.location.hash = caseId ? href('home', caseId) : href('imports');
    }} /> : isPublicPage(page) ?
      <Suspense fallback={<p role="status">{locale.t('loading')}</p>}>
        {page === 'welcome' ? <Welcome onLanguage={(value) => changePreference('language', value)} onPlayDemo={() => {
          setPlayDemo(true);
          window.location.hash = href('auto');
        }} /> :
          <Auth key={page} page={page} onLanguage={(value) => changePreference('language', value)}
            demo={demo}
            onConnect={(token, session) => {
              const matched = session?.investigator_token === token ? session : undefined;
              setDemo(matched);
              if (!matched) setPlayDemo(false);
              setCredential(token);
            }} />}
      </Suspense> :
      <Shell preferences={preferences} changePreference={changePreference} resetPreferences={() => setPreferences(defaults)}
        hash={hash} requestedRoute={{ ...requestedRoute, page }} credential={credential}
        demo={demo} demoMode={demo ? true : demoMode} playDemo={playDemo} clearPlayDemo={() => setPlayDemo(false)}
        setCredential={(token) => {
          if (!token) { setDemo(undefined); setPlayDemo(false); }
          setCredential(token);
        }} />}
  </Locale.Provider>;
}

function AutoConnect({ onConnect, onDemoMode }: {
  onConnect: (session: DemoSession, caseId?: string) => void;
  onDemoMode: (enabled: boolean) => void;
}) {
  const { t } = useLocale();
  const { t: publicText } = usePublicLocale();
  const [attempt, setAttempt] = useState(0);
  const connection = useLoad(async (signal) => {
    await Promise.resolve();
    signal.throwIfAborted();
    const session = await getDemoSession(signal).catch((failure: unknown) => {
      if (!signal.aborted && failure instanceof ApiError && failure.status === 404) {
        onDemoMode(false);
        throw new Error(publicText('demoDisabled'));
      }
      throw failure;
    });
    signal.throwIfAborted();
    onDemoMode(true);
    const cases = await listCases(session.investigator_token, signal);
    const latest = cases.reduce<(typeof cases)[number] | undefined>((current, record) =>
      !current || Date.parse(record.created_at) > Date.parse(current.created_at) ? record : current, undefined);
    if (!signal.aborted && parseHash(window.location.hash).page === 'auto') onConnect(session, latest?.id);
  }, [attempt]);

  return <main id="main-content">
    <h1>{t('auto')}</h1>
    {connection.status === 'error'
      ? <ErrorState message={connection.message}
        retryLabel={t('retry')} onRetry={() => setAttempt((value) => value + 1)} />
      : <LoadingSkeleton label={t('connecting')} rows={2} />}
    <p><a href={href('signin')}>{publicText('signin')}</a></p>
  </main>;
}

function Shell({ preferences, changePreference, resetPreferences, hash, requestedRoute, credential, setCredential,
  demo, demoMode, playDemo, clearPlayDemo }: {
  hash: string;
  requestedRoute: Route & { page: ShellPage };
  credential: string;
  setCredential: (value: string) => void;
  demo?: DemoSession;
  demoMode?: boolean;
  playDemo: boolean;
  clearPlayDemo: () => void;
  preferences: Preferences;
  changePreference: <K extends keyof Preferences>(key: K, value: Preferences[K]) => void;
  resetPreferences: () => void;
}) {
  const { language, theme, voice, speech } = preferences;
  const { t } = useLocale();
  const [tourCase, setTourCase] = useState<DemoCase>();
  const [connectionRetry, setConnectionRetry] = useState(0);
  const [lastCase, setLastCase] = useState<string>();
  const [collapsed, setCollapsed] = useState(() => readSidebar());
  const [drawer, setDrawer] = useState(false);
  const [palette, setPalette] = useState(false);
  const [assistant, setAssistant] = useState(false);
  const [assistantVisited, setAssistantVisited] = useState(false);
  const [voiceRequest, setVoiceRequest] = useState(0);
  const handledVoiceRequest = useRef(0);
  const [reload, setReload] = useState(0);
  const [searchVersion, setSearchVersion] = useState(0);
  const content = useRef<HTMLElement>(null);
  const route = requestedRoute;
  const [validatedCredential, setValidatedCredential] = useState('');
  const token = credential === validatedCredential ? credential : '';
  const casePage = casePages.find((page) => page === route.page);
  const { result: cases } = useVisiblePoll(async (signal) => {
    const records = await listCases(credential, signal);
    if (!signal.aborted) setValidatedCredential(credential);
    return records;
  }, [credential, reload, connectionRetry], 10_000, Boolean(credential));
  const soleCase = cases.status === 'ready' && cases.value.length === 1 ? cases.value[0]?.id : undefined;
  const caseId = token ? route.caseId ?? (route.page === 'home' ? soleCase ?? lastCase : lastCase ?? soleCase) : undefined;
  const selected = cases.status === 'ready' ? cases.value.find((record) => record.id === caseId) : undefined;
  const assistantRoute = route.page === 'assistant';
  const assistantVisible = assistantRoute || assistant;
  if (assistantVisible && !assistantVisited) setAssistantVisited(true);

  useEffect(() => {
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
    window.addEventListener('keydown', onKeys);
    mobile.addEventListener('change', onResize);
    return () => {
      window.removeEventListener('keydown', onKeys);
      mobile.removeEventListener('change', onResize);
    };
  }, []);

  useEffect(() => {
    if (!token) return;
    if (route.caseId) setLastCase(route.caseId);
    else if (route.page === 'home' && soleCase) setLastCase(soleCase);
  }, [token, route.caseId, route.page, soleCase]);

  const previousHash = useRef(hash);
  useEffect(() => {
    if (previousHash.current !== hash && !(route.page === 'home' &&
      /^#\/($|\?)/.test(previousHash.current) && /^#\/($|\?)/.test(hash))) {
      setDrawer(false);
      setAssistant(false);
      if (!document.activeElement?.closest('.demo-tour')) content.current?.focus();
    }
    previousHash.current = hash;
  }, [hash, route.page]);

  function toggleNav() {
    setCollapsed(!collapsed);
    saveSidebar(!collapsed);
  }

  function disconnect() {
    setCredential('');
    setValidatedCredential('');
    setLastCase(undefined);
    setTourCase(undefined);
    setAssistant(false);
    setPalette(false);
    setVoiceRequest(0);
    handledVoiceRequest.current = 0;
  }

  function navigateTour(page: Page) {
    if (!tourCase || !demo) return;
    const { id, evidenceId, excludedEvidenceId } = tourCase;
    const target = page === 'evidence' && evidenceId ? sourceHref(id, evidenceId)
      : page === 'what-if' && excludedEvidenceId ? whatIfHref(id, 'evidence', excludedEvidenceId)
      : href(page, id);
    setLastCase(id);
    window.location.hash = target;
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
    ...navigationPages().map((page) => ({ label: t(page), keywords: `${english(page)} ${page}`, run: () => go(page) })),
    { label: t(theme), keywords: english('theme'), run: cycleTheme },
    ...(voice ? [{ label: t('voice'), keywords: english('voice'), run: () => openAssistant(true) }] : []),
    ...(credential ? [{ label: t('disconnect'), keywords: english('disconnect'), run: disconnect }] : []),
  ];
  const pickCase = <p><a href={href('cases')}>{t('pickCase')}</a></p>;
  const loadingView = <LoadingSkeleton label={t('loading')} rows={2} />;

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
        <a className="wordmark mobile-brand" href={href('home')}><ProductMark />ForensicIQ</a>
        <div className="breadcrumb">
          {selected && <><a href={href('cases', caseId)}>{selected.title}</a><span aria-hidden="true"> / </span></>}
          <span>{t(route.page)}</span>
        </div>
        {token && <form className="top-search" role="search" aria-label={t('globalSearch')} onSubmit={(event) => {
          event.preventDefault();
          const query = String(new FormData(event.currentTarget).get('q') ?? '').trim();
          if (!query) return;
          const target = globalSearchHref(query);
          if (window.location.hash === target) setSearchVersion((version) => version + 1);
          else window.location.hash = target;
        }}>
          <input type="search" name="q" aria-label={t('globalSearch')} placeholder={t('globalSearch')}
            autoComplete="off" spellCheck={false} required />
          <button className="secondary icon-control" aria-label={t('search')}><Icon name="search" /></button>
        </form>}
        <div className="top-controls">
          <span className="connection" role="status">{!credential ? t('disconnected')
            : cases.status === 'loading' ? t('connecting') : token && cases.status === 'ready'
              ? t('connected') : t('disconnected')}</span>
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
          {credential && <button className="secondary disconnect" onClick={disconnect}>{t('disconnect')}</button>}
        </div>
      </header>
      <main id="main-content" tabIndex={-1} ref={content}>
        {!assistantRoute && <h1>{t(route.page)}</h1>}
        {demo && token === demo.investigator_token && <DemoRunner session={demo} dashboard={route.page === 'home'}
          autoStart={playDemo} onStart={clearPlayDemo} onFinish={(result) => {
            setTourCase(result);
            setReload((version) => version + 1);
            window.location.hash = href('home', result.id);
          }} />}
        {tourCase && demo && <DemoTour onNavigate={navigateTour}
          onDismiss={() => { setTourCase(undefined); content.current?.focus(); }} />}
        {!credential && route.page !== 'assistant' && route.page !== 'settings' && route.page !== 'playbooks'
          && <Connect onConnect={setCredential} showTour={route.page === 'home'} />}
        {credential && (!token || route.page !== 'cases') && cases.status === 'error' &&
          <ErrorState message={cases.message} retryLabel={t('retry')} onRetry={() => setConnectionRetry(connectionRetry + 1)} />}
        <Suspense fallback={loadingView}>
          {route.page === 'cases' && token && <Cases token={token} cases={cases} selection={caseId}
            refresh={() => setReload((version) => version + 1)} onDisconnect={disconnect}
            onSelect={(id) => { setLastCase(id); window.location.hash = href('cases', id); }} />}
          {route.page === 'home' && token && (caseId ? <Dashboard key={caseId} token={token} caseId={caseId} />
            : cases.status === 'loading' ? loadingView : pickCase)}
          {route.page === 'imports' && token && <Imports key={token} token={token} demo={demoMode}
            caseCount={cases.status === 'ready' ? cases.value.length : undefined} />}
          {route.page === 'globalSearch' && token && <GlobalSearch
            key={JSON.stringify([route.query, searchVersion])} token={token} query={route.query} />}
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
          {casePage === 'requests' && token && caseId && <RequestsView key={caseId} token={token} caseId={caseId} />}
          {casePage === 'handover' && token && caseId && <HandoverView key={caseId} token={token} caseId={caseId} />}
          {casePage === 'gaps' && token && caseId && <GapsView key={caseId} token={token} caseId={caseId} />}
          {casePage === 'authenticity' && token && (caseId
            ? <AuthenticityView key={caseId} token={token} caseId={caseId} /> : pickCase)}
          {casePage === 'what-if' && token && caseId && <WhatIfView
            key={JSON.stringify([caseId, route.evidenceId, route.observationId])} token={token} caseId={caseId}
            evidenceId={route.evidenceId} observationId={route.observationId} />}
          {casePage === 'search' && token && (caseId
            ? <SearchView key={JSON.stringify([caseId, route.query, searchVersion])} token={token} caseId={caseId}
              initialQuery={route.query} />
            : pickCase)}
          {casePage === 'evidence' && token && caseId && (route.evidenceId
            ? <EvidenceSource key={`${caseId}/${route.evidenceId}`} token={token} caseId={caseId}
              evidenceId={route.evidenceId} observationId={route.observationId} />
            : <EvidenceView key={caseId} token={token} caseId={caseId} />)}
        </Suspense>
        {token && caseId && <Suspense fallback={loadingView}>
          <CaseInvestigation key={caseId} token={token} caseId={caseId}
            page={casePage} subjectId={route.subjectId} />
        </Suspense>}
        <Dialog open={assistantVisible} inline={assistantRoute} label={t('assistant')}
          className={assistantRoute ? 'assistant-page' : 'assistant-drawer'} onClose={() => setAssistant(false)}>
          <Suspense fallback={loadingView}>
            {assistantVisited && <Assistant key={`${Boolean(token)}:${caseId ?? ''}`} token={token} caseId={caseId}
              visible={assistantVisible} docked={!assistantRoute} voiceRequest={voiceRequest}
              handledVoiceRequest={handledVoiceRequest}
              voiceEnabled={voice} speechLocale={languages[speech || language].locale}
              onClose={() => setAssistant(false)} onNavigate={go} />}
          </Suspense>
        </Dialog>
      </main>
      {!assistantRoute && <button type="button" className="ask-fab" onClick={() => openAssistant()}>
        <AssistantMark />{t('assistant')}
      </button>}
    </div>
    {palette && <Palette commands={commands} close={() => setPalette(false)} />}
  </div>;
}

function Connect({ onConnect, showTour }: { onConnect: (token: string) => void; showTour: boolean }) {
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
    {showTour && <p><a href={href('welcome')}>{t('productTour')}</a></p>}
  </section>;
}

if (!window.location.hash) window.history.replaceState(window.history.state, '', href('welcome'));

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
