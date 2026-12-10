import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ApiError, getDemoSession, isVictimToken, normalizeToken } from '../api';
import type { DemoSession } from '../api';
import { usePublicLocale } from '../i18n/publicMessages';
import { href } from '../shell/routes';
import { Backdrop, Brand, LanguagePicker, SafetyFooter } from './PublicParts';
import type { LanguageProps } from './PublicParts';

type DemoRole = 'investigator' | 'reviewer' | 'victim';
type Connect = (token: string, victim: boolean, session?: DemoSession) => void;

export default function Auth({ page, onConnect, onLanguage, demo, playDemo }: LanguageProps & {
  page: 'signin' | 'signup';
  onConnect: Connect;
  demo?: DemoSession;
  playDemo: boolean;
}) {
  const { t } = usePublicLocale();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, []);
  const signingIn = page === 'signin';

  return <div className="public-site public-auth">
    <Backdrop src={signingIn ? '/media/signin-1.mp4' : '/media/signup-1.mp4'} />
    <div className="auth-veil" aria-hidden="true" />
    <header className="auth-header"><Brand /><LanguagePicker onLanguage={onLanguage} /></header>
    <main className="auth-main">
      <div className="auth-card">
        <div className="auth-intro">
          <p className="public-kicker">{t(page)}</p>
          <h1 ref={heading} tabIndex={-1}>{t(signingIn ? 'authHeading' : 'authRequestHeading')}</h1>
          <a className="public-text-link" href={href('welcome')}>{t('productTour')}</a>
        </div>
        <div className="auth-content">
          {signingIn ? <SignIn onConnect={onConnect} demo={demo} playDemo={playDemo} /> : <RequestAccess />}
        </div>
      </div>
      {!signingIn && <section className="auth-local" aria-labelledby="local-demo-title">
        <h2 id="local-demo-title">{t('authLocal')}</h2>
        <ol>
          <li>{t('authApiStep')}<pre><code>{t('authApiCommand')}</code></pre></li>
          <li>{t('authWebStep')}<pre><code>{t('authWebCommand')}</code></pre></li>
          <li>{t('authLastStep')}</li>
        </ol>
      </section>}
    </main>
    <SafetyFooter />
  </div>;
}

function SignIn({ onConnect, demo, playDemo }: { onConnect: Connect; demo?: DemoSession; playDemo: boolean }) {
  const { t } = usePublicLocale();
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState<'tokenInvalid' | 'authFailed'>();
  const [demoError, setDemoError] = useState<'demoDisabled' | 'authFailed'>();
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  useEffect(() => {
    if (!playDemo) return;
    const timer = window.setTimeout(() => void connect('investigator'), 0);
    return () => window.clearTimeout(timer);
  }, [playDemo]);

  async function connect(role?: DemoRole) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError(undefined);
    setDemoError(undefined);
    try {
      const session = role ? await getDemoSession(controller.signal) : demo;
      if (controller.signal.aborted) return;
      if (role && session && field.current) field.current.value = session[`${role}_token`] ?? '';
      let token: string;
      try {
        token = normalizeToken(field.current?.value ?? '');
      } catch {
        setError('tokenInvalid');
        field.current?.focus();
        return;
      }
      const victim = await isVictimToken(token, controller.signal);
      if (controller.signal.aborted) return;
      onConnect(token, victim, session);
      window.location.hash = href('home');
    } catch (failure) {
      if (!controller.signal.aborted) {
        if (role) setDemoError(failure instanceof ApiError && failure.status === 404 ? 'demoDisabled' : 'authFailed');
        else setError('authFailed');
      }
    } finally {
      if (!controller.signal.aborted) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  return <>
    <div className="auth-demo">
      <button className="public-button public-secondary" type="button" disabled={busy}
        onClick={() => void connect('investigator')}>{t('useDemo')}</button>
      {demo && <div className="auth-demo-roles">
        <button className="public-text-link" type="button" disabled={busy} onClick={() => void connect('reviewer')}>{t('asReviewer')}</button>
        {demo.victim_token && <button className="public-text-link" type="button" disabled={busy}
          onClick={() => void connect('victim')}>{t('asVictim')}</button>}
      </div>}
      {demoError && <p role="alert">{t(demoError)}</p>}
    </div>
    <p id="auth-token-help">{t('tokenHelp')}</p>
    <form onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); void connect(); }} noValidate>
      <label htmlFor="auth-token">{t('token')}</label>
      <div className="auth-token">
        <input id="auth-token" ref={field} name="token" type={visible ? 'text' : 'password'}
          autoComplete="off" spellCheck={false} autoCapitalize="off" required readOnly={busy}
          aria-invalid={Boolean(error)} aria-describedby={error ? 'auth-token-help auth-token-error' : 'auth-token-help'}
          onChange={() => setError(undefined)} />
        <button className="public-button public-secondary" type="button" aria-controls="auth-token"
          onClick={() => setVisible(!visible)}>{t(visible ? 'authHide' : 'authShow')}</button>
      </div>
      {error && <p id="auth-token-error" role="alert">{t(error)}</p>}
      <button className="public-button" type="submit" disabled={busy}>{t('signin')}</button>
      <p className="auth-status" role="status">{busy ? t('connecting') : ''}</p>
    </form>
    <a className="public-text-link" href={href('signup')}>{t('signup')}</a>
  </>;
}

function RequestAccess() {
  const { t } = usePublicLocale();
  const [preview, setPreview] = useState(false);
  return <>
    <p>{t('authIssue')}</p>
    <form onSubmit={(event) => { event.preventDefault(); setPreview(true); }}>
      <label htmlFor="auth-role">{t('authRole')}</label>
      <select id="auth-role" name="role" required defaultValue="" onChange={() => setPreview(false)}>
        <option value="" disabled>{t('authChooseRole')}</option>
        <option value="investigator">{t('investigator')}</option>
        <option value="reviewer">{t('reviewer')}</option>
      </select>
      <button className="public-button" type="submit">{t('authPreview')}</button>
      <p className="auth-status" role="status">{preview ? t('authPreviewed') : ''}</p>
    </form>
    <a className="public-text-link" href={href('signin')}>{t('signin')}</a>
  </>;
}
