import { lazy, StrictMode, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { getDemoSession, isVictimToken, listCases, normalizeToken } from './api';
import type { DemoSession } from './api';
import { DemoRunner } from './demo/DemoRunner';
import type { DemoCase } from './demo/DemoRunner';
import { DemoTour } from './demo/DemoTour';
import { Locale, localeTools, useLocale } from './i18n/context';
import { usePublicLocale } from './i18n/publicMessages';
import { isLanguage, languages, translator } from './i18n/messages';
import { Dialog } from './shell/Dialog';
import { AssistantMark, ProductMark } from './shell/BrandMarks';
import { Icon } from './shell/Icon';
import { Navigation } from './shell/Navigation';
import { navigationPages } from './shell/navGroups';
import { Palette } from './shell/Palette';
import { clearPreferences, preferenceKeys, readPreference, readSidebar, saveSidebar, themes, writePreference } from './shell/preferences';
import type { Preferences } from './shell/preferences';
import { casePages, href, isPublicPage, parseHash, searchHref, sourceHref, whatIfHref } from './shell/routes';
import type { Page, Route, ShellPage } from './shell/routes';
import { ErrorState, LoadingSkeleton, useLoad } from './ui';
import type { DemoRole } from './views/Investigation';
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
const ComplaintWizard = lazy(() => import('./views/ComplaintWizard').then((module) => ({ default: module.ComplaintWizard })));
const Complaints = lazy(() => import('./views/Complaints').then((module) => ({ default: module.Complaints })));
const VictimComplaints = lazy(() => import('./views/VictimComplaints').then((module) => ({ default: module.VictimComplaints })));
const VictimComplaintDetail = lazy(() => import('./views/VictimComplaintDetail').then((module) => ({ default: module.VictimComplaintDetail })));
const VictimNotice = lazy(() => import('./views/VictimNotice').then((module) => ({ default: module.VictimNotice })));
const VictimUpdates = lazy(() => import('./views/VictimUpdates').then((module) => ({ default: module.VictimUpdates })));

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
  const [verified, setVerified] = useState<{ credential: string; victim: boolean }>();
  const [demo, setDemo] = useState<DemoSession>();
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
    {isPublicPage(page) ?
      <Suspense fallback={<p role="status">{locale.t('loading')}</p>}>
        {page === 'welcome' ? <Welcome onLanguage={(value) => changePreference('language', value)} onPlayDemo={() => {
          setPlayDemo(true);
          window.location.hash = href('signin');
        }} /> :
          <Auth key={page} page={page} onLanguage={(value) => changePreference('language', value)}
            demo={demo} playDemo={playDemo}
            onConnect={(token, victim, session) => {
              const matched = session && Object.values(session).includes(token) ? session : undefined;
              setDemo(matched);
              if (!matched || token !== matched.investigator_token) setPlayDemo(false);
              setVerified({ credential: token, victim });
              setCredential(token);
            }} />}
      </Suspense> :
      <Shell preferences={preferences} changePreference={changePreference} resetPreferences={() => setPreferences(defaults)}
        hash={hash} requestedRoute={{ ...requestedRoute, page }} credential={credential} verified={verified}
        demo={demo} setDemo={setDemo} playDemo={playDemo} clearPlayDemo={() => setPlayDemo(false)}
        setCredential={(token) => {
          if (!token) { setDemo(undefined); setPlayDemo(false); }
          setVerified(undefined);
          setCredential(token);
        }} />}
  </Locale.Provider>;
}

function Shell({ preferences, changePreference, resetPreferences, hash, requestedRoute, credential, setCredential, verified,
  demo, setDemo, playDemo, clearPlayDemo }: {
  hash: string;
  requestedRoute: Route & { page: ShellPage };
  credential: string;
  setCredential: (value: string) => void;
  verified?: { credential: string; victim: boolean };
  demo?: DemoSession;
  setDemo: (session: DemoSession) => void;
  playDemo: boolean;
  clearPlayDemo: () => void;
  preferences: Preferences;
  changePreference: <K extends keyof Preferences>(key: K, value: Preferences[K]) => void;
  resetPreferences: () => void;
}) {
  const { language, theme, voice, speech } = preferences;
  const { t } = useLocale();
  const { t: publicText } = usePublicLocale();
  const [tourCase, setTourCase] = useState<DemoCase>();
  const [connectionRetry, setConnectionRetry] = useState(0);
  const [detectedRole, setRole] = useState<DemoRole>('');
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
  const identity = useLoad(async (signal) => verified?.credential === credential ? verified : ({
    credential, victim: Boolean(credential) && await isVictimToken(credential, signal),
  }), [credential, connectionRetry, verified]);
  const connected = identity.status === 'ready' && identity.value.credential === credential;
  const token = connected ? credential : '';
  const demoConnected = Boolean(token && demo && Object.values(demo).includes(token));
  const victim = connected && identity.value.victim;
  const role = demoConnected && demo
    ? token === demo.reviewer_token ? 'reviewer' : token === demo.investigator_token ? 'investigator' : ''
    : detectedRole;
  const navRole = victim ? 'victim' : role;
  const requestedPortal = requestedRoute.page === 'victimNew' || requestedRoute.page === 'victimList'
    || requestedRoute.page === 'victimDetail';
  const portal = victim || requestedPortal;
  const route = victim && !requestedPortal ? { page: 'victimNew' as const } : requestedRoute;
  const caseId = token && !portal ? route.caseId ?? lastCase : undefined;
  const casePage = casePages.find((page) => page === route.page);
  const cases = useLoad((signal) => token && !victim ? listCases(token, signal) : Promise.resolve([]), [token, victim, reload]);
  const selected = cases.status === 'ready' ? cases.value.find((record) => record.id === caseId) : undefined;
  const assistantRoute = route.page === 'assistant';
  const assistantVisible = assistantRoute || assistant;
  if (assistantVisible && !assistantVisited) setAssistantVisited(true);

  useEffect(() => {
    if (!token || demo) return;
    const controller = new AbortController();
    void getDemoSession(controller.signal).then((session) => {
      if (!controller.signal.aborted && Object.values(session).includes(token)) setDemo(session);
    }).catch(() => {});
    return () => controller.abort();
  }, [token, demo, setDemo]);

  useEffect(() => {
    if (victim && !requestedPortal) window.location.replace(href('victimNew'));
  }, [victim, requestedPortal, hash]);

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
    if (token && route.caseId) setLastCase(route.caseId);
  }, [token, route.caseId]);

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
    setRole('');
    setLastCase(undefined);
    setTourCase(undefined);
    setAssistant(false);
    setPalette(false);
    setVoiceRequest(0);
    handledVoiceRequest.current = 0;
  }

  function reconnect(token: string, target: string) {
    setRole('');
    setCredential(token);
    window.location.hash = target;
  }

  function navigateTour(page: Page) {
    if (!tourCase || !demo) return;
    const { id, evidenceId, excludedEvidenceId } = tourCase;
    if (page === 'victimList') {
      if (demo.victim_token) reconnect(demo.victim_token, href(page));
      return;
    }
    const target = page === 'evidence' && evidenceId ? sourceHref(id, evidenceId)
      : page === 'what-if' && excludedEvidenceId ? whatIfHref(id, 'evidence', excludedEvidenceId)
      : href(page, id);
    setLastCase(id);
    if (credential !== demo.investigator_token) reconnect(demo.investigator_token, target);
    else window.location.hash = target;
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
    ...navigationPages(navRole).map((page) => ({ label: t(page), keywords: `${english(page)} ${page}`, run: () => go(page) })),
    { label: t(theme), keywords: english('theme'), run: cycleTheme },
    ...(voice && !portal ? [{ label: t('voice'), keywords: english('voice'), run: () => openAssistant(true) }] : []),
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
      <Navigation page={route.page} caseId={caseId} role={navRole} collapsed={collapsed} onToggle={toggleNav} />
    </aside>
    {drawer && <Dialog open onClose={() => setDrawer(false)} label={t('navigation')} className="nav-drawer">
      <Navigation page={route.page} caseId={caseId} role={navRole} onToggle={() => setDrawer(false)} onNavigate={() => setDrawer(false)} />
    </Dialog>}
    <div className="shell-body">
      <header className="shell-topbar">
        <button className="secondary icon-control mobile-menu" aria-label={t('navigation')} aria-expanded={drawer}
          onClick={() => setDrawer(true)}><Icon name="menu" /></button>
        <a className="wordmark mobile-brand" href={href(victim ? 'victimNew' : 'home')}><ProductMark />ForensicIQ</a>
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
          <span className="connection" role="status">{!credential || identity.status === 'error' ? t('disconnected')
            : !connected || (!victim && cases.status === 'loading') ? t('connecting') : victim || cases.status === 'ready'
              ? `${t('connected')} · ${t(navRole || 'roleUnknown')}` : t('disconnected')}</span>
          <select aria-label={t('language')} title={t('language')} value={language} onChange={(event) => {
            if (isLanguage(event.target.value)) changePreference('language', event.target.value);
          }}>
            {Object.entries(languages).map(([value, entry]) =>
              <option key={value} value={value} lang={value}>{entry.name}</option>)}
          </select>
          <button className="secondary theme-control" aria-label={`${t('theme')} · ${t(theme)}`}
            onClick={cycleTheme}>{t(theme)}</button>
          {voice && !portal && <button className="secondary icon-control" title={t('voice')} aria-label={t('voice')}
            onClick={() => openAssistant(true)}><Icon name="voice" /></button>}
          <button className="secondary icon-control" title={t('commands')} aria-label={t('commands')}
            aria-keyshortcuts="Control+k Meta+k" onClick={() => setPalette(true)}><Icon name="search" /></button>
          {credential && <button className="secondary disconnect" onClick={disconnect}>{t('disconnect')}</button>}
        </div>
      </header>
      <main id="main-content" tabIndex={-1} ref={content}>
        {!assistantRoute && <h1>{t(route.page)}</h1>}
        {demoConnected && demo && <nav className="demo-actions" aria-label="Demo accounts">
          {token !== demo.investigator_token && <button className="secondary" type="button"
            onClick={() => reconnect(demo.investigator_token, href('home', lastCase))}>{t('investigator')}</button>}
          {token !== demo.reviewer_token && <button className="secondary" type="button"
            onClick={() => reconnect(demo.reviewer_token, href('home', lastCase))}>{publicText('asReviewer')}</button>}
          {demo.victim_token && token !== demo.victim_token && <button className="secondary" type="button"
            onClick={() => demo.victim_token && reconnect(demo.victim_token, href('victimList'))}>{publicText('asVictim')}</button>}
        </nav>}
        {demo && token === demo.investigator_token && <DemoRunner session={demo} dashboard={route.page === 'home'}
          autoStart={playDemo} onStart={clearPlayDemo} onFinish={(result) => {
            setTourCase(result);
            setReload((version) => version + 1);
            window.location.hash = href('home', result.id);
          }} />}
        {tourCase && demo && <DemoTour onNavigate={navigateTour} victimAvailable={Boolean(demo.victim_token)}
          onDismiss={() => { setTourCase(undefined); content.current?.focus(); }} />}
        {portal && <Suspense fallback={loadingView}><VictimNotice /></Suspense>}
        {!credential && route.page !== 'assistant' && route.page !== 'settings' && route.page !== 'playbooks'
          && <Connect onConnect={setCredential} showTour={route.page === 'home'} />}
        {credential && !connected && identity.status === 'error' &&
          <ErrorState message={identity.message} retryLabel={t('retry')} onRetry={() => setConnectionRetry(connectionRetry + 1)} />}
        {portal && token && !victim && <p role="alert">{t('complaintForbidden')}</p>}
        <Suspense fallback={loadingView}>
        {victim && token && route.page === 'victimNew' && <ComplaintWizard token={token} language={language} voice={voice}
          onLanguage={(value) => changePreference('language', value)} />}
        {victim && token && route.page === 'victimList' && <VictimComplaints token={token} />}
        {victim && token && route.page === 'victimDetail' && route.complaintId &&
          <VictimComplaintDetail key={route.complaintId} token={token} id={route.complaintId} />}
        {!portal && <>
        {token && route.page !== 'cases' && cases.status === 'error' &&
          <p role="alert"><a href={href('cases')}>{t('failed')} {t('cases')}</a></p>}
        {route.page === 'cases' && token && <Cases token={token} cases={cases} selection={caseId}
          refresh={() => setReload((version) => version + 1)} onDisconnect={disconnect}
          casePanel={(id) => <Suspense fallback={loadingView}>
            <VictimUpdates key={id} token={token} caseId={id} role={role} setRole={setRole} />
          </Suspense>}
          onSelect={(id) => { setLastCase(id); window.location.hash = href('cases', id); }} />}
        {route.page === 'complaints' && token && <Complaints token={token} role={role} setRole={setRole}
          onCase={(id) => { setReload((version) => version + 1); window.location.hash = href('cases', id); }} />}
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
          : <EvidenceView key={caseId} token={token} caseId={caseId} role={role} setRole={setRole} />)}
        </>}
        </Suspense>
        {!portal && token && caseId && <Suspense fallback={loadingView}>
          <CaseInvestigation key={caseId} token={token} caseId={caseId}
            page={casePage} subjectId={route.subjectId} role={role} setRole={setRole} />
        </Suspense>}
        {!portal && <Dialog open={assistantVisible} inline={assistantRoute} label={t('assistant')}
          className={assistantRoute ? 'assistant-page' : 'assistant-drawer'} onClose={() => setAssistant(false)}>
          <Suspense fallback={loadingView}>
            {assistantVisited && <Assistant key={`${Boolean(token)}:${caseId ?? ''}`} token={token} caseId={caseId}
              visible={assistantVisible} docked={!assistantRoute} voiceRequest={voiceRequest}
              handledVoiceRequest={handledVoiceRequest}
              voiceEnabled={voice} speechLocale={languages[speech || language].locale}
              onClose={() => setAssistant(false)} onNavigate={go} />}
          </Suspense>
        </Dialog>}
      </main>
      {!assistantRoute && !portal && <button type="button" className="ask-fab" onClick={() => openAssistant()}>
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
