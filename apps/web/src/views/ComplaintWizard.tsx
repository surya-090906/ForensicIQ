import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ApiError, createComplaint, getComplaint, submitComplaint } from '../api';
import { Locale, localeTools } from '../i18n/context';
import { isLanguage, languages } from '../i18n/messages';
import type { Language } from '../i18n/messages';
import { complaintHref } from '../shell/routes';
import { useVoice } from '../shell/useVoice';
import { Feedback, formatMinorUnits } from '../ui';
import { currencyDigits, parseAmount, readDraft, saveDraft, validComplaintText } from './complaintLogic';

const steps = ['complaintLanguage', 'complaintSummary', 'complaintWhen', 'complaintAmount', 'complaintReview'] as const;

export function ComplaintLanguage({ value, onChange }: { value: Language; onChange: (value: Language) => void }) {
  return <select value={value} onChange={(event) => {
    if (isLanguage(event.target.value)) onChange(event.target.value);
  }}>
    {Object.entries(languages).map(([key, entry]) => <option key={key} value={key} lang={key}>{entry.name}</option>)}
  </select>;
}

export function ComplaintWizard({ token, language, voice, onLanguage }: {
  token: string; language: Language; voice: boolean; onLanguage: (language: Language) => void;
}) {
  const [draft, setDraft] = useState(() => readDraft(language));
  const [step, setStep] = useState(() => draft.serverId ? steps.length - 1 : 0);
  const [storageFailed, setStorageFailed] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const submitted = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const tools = localeTools(draft.language);
  const { t, number } = tools;
  const summaryLength = Array.from(draft.summary).length;
  const currency = draft.currency.trim().toUpperCase();
  const validCurrency = !currency || /^[A-Z]{3}$/.test(currency);
  const minor = validCurrency ? parseAmount(draft.amount, currency ? currencyDigits(currency) : 2) : undefined;
  const dictation = useVoice(languages[draft.language].locale, (transcript) => {
    setDraft((current) => ({ ...current,
      summary: Array.from([current.summary, transcript].filter(Boolean).join(' ')).slice(0, 4000).join('') }));
  });

  useEffect(() => () => pending.current?.abort(), []);

  function change<K extends keyof typeof draft>(key: K, value: typeof draft[K]) {
    const next = { ...draft, [key]: value };
    setDraft(next);
    setError('');
  }

  useEffect(() => {
    if (!submitted.current) setStorageFailed(!saveDraft(draft));
  }, [draft]);

  function move(next: number) {
    dictation.stop();
    setError('');
    setStep(next);
    requestAnimationFrame(() => heading.current?.focus());
  }

  async function proceed(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    if (step === 1 && !validComplaintText(draft.summary, 4000)) return setError(t('complaintSummaryInvalid'));
    if (step === 2 && !draft.unknown && draft.incident.includes('\0')) return setError(t('complaintInvalid'));
    if (step === 3 && (!validCurrency || (draft.amount.trim() && minor === undefined))) return setError(t('complaintAmountInvalid'));
    if (step < steps.length - 1) return move(step + 1);
    if (draft.reference.trim() && !validComplaintText(draft.reference, 200)) return setError(t('complaintReferenceInvalid'));

    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    try {
      let id = draft.serverId;
      if (!id) {
        const created = await createComplaint(token, {
          language: draft.language, summary: draft.summary, amount_minor: minor,
          incident_at_text: !draft.unknown && draft.incident ? draft.incident : undefined,
          currency: currency || undefined,
        }, controller.signal);
        if (controller.signal.aborted) return;
        id = created.id;
        change('serverId', id);
        setStorageFailed(!saveDraft({ ...draft, serverId: id }));
      }
      try {
        await submitComplaint(token, id, draft.reference, controller.signal);
      } catch (failure) {
        if (failure instanceof ApiError && failure.status === 404 && !controller.signal.aborted) {
          change('serverId', undefined);
        }
        if (!(failure instanceof ApiError && failure.status === 409)) throw failure;
        const existing = await getComplaint(token, id, controller.signal);
        if (existing.status === 'draft') throw failure;
      }
      if (!controller.signal.aborted) {
        submitted.current = true;
        saveDraft(null);
        window.location.hash = complaintHref(id);
      }
    } catch (failure) {
      if (!controller.signal.aborted) setError(t(failure instanceof ApiError && failure.status === 403
        ? 'complaintForbidden' : 'complaintSaveFailed'));
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <Locale.Provider value={tools}>
    <section className="panel complaint-panel" lang={draft.language}>
      <p className="muted">{t('complaintStep').replace('{step}', number(step + 1)).replace('{total}', number(steps.length))}</p>
      <h2 ref={heading} tabIndex={-1}>{t(steps[step])}</h2>
      <p>{t('complaintSensitive')}</p>
      {storageFailed && <Feedback>{t('complaintStorageFailed')}</Feedback>}
      <form onSubmit={proceed} noValidate>
        <fieldset disabled={busy} className="complaint-fields">
          {step === 0 && <label className="field">{t('language')}
            <ComplaintLanguage value={draft.language} onChange={(value) => { change('language', value); onLanguage(value); }} />
          </label>}
          {step === 1 && <div className="field">
            <label htmlFor="complaint-summary">{t('complaintSummary')}</label>
            <textarea id="complaint-summary" required rows={6} value={draft.summary} aria-describedby="complaint-count"
              onChange={(event) => change('summary', event.target.value)} />
            <p className="field-hint" id="complaint-count">{number(summaryLength)} / {number(4000)}</p>
            {voice && <div className="actions">
              <button type="button" className="secondary" disabled={!dictation.canDictate}
                onClick={dictation.dictate}>{t(dictation.listening ? 'stop' : 'complaintDictate')}</button>
              {(!dictation.canDictate || dictation.notice) && <p role="status">{t(dictation.notice ?? 'voiceUnavailable')}</p>}
            </div>}
          </div>}
          {step === 2 && <div className="field">
            <label htmlFor="complaint-when">{t('complaintWhen')}</label>
            <input id="complaint-when" value={draft.incident} disabled={draft.unknown}
              onChange={(event) => change('incident', event.target.value)} />
            <label><input type="checkbox" checked={draft.unknown}
              onChange={(event) => change('unknown', event.target.checked)} /> {t('complaintUnsure')}</label>
          </div>}
          {step === 3 && <>
            <label className="field">{t('complaintAmount')}<input inputMode="decimal" value={draft.amount}
              placeholder="1,00,000.50" onChange={(event) => change('amount', event.target.value)} /></label>
            <label className="field">{t('complaintCurrency')}<input value={draft.currency}
              placeholder="INR" onChange={(event) => change('currency', event.target.value)} /></label>
          </>}
          {step === 4 && <>
            <dl className="complaint-details">
              <dt>{t('language')}</dt><dd>{languages[draft.language].name}</dd>
              <dt>{t('complaintSummary')}</dt><dd>{draft.summary}</dd>
              <dt>{t('complaintWhen')}</dt><dd>{!draft.unknown && draft.incident ? draft.incident : t('complaintUnknown')}</dd>
              <dt>{t('complaintAmount')}</dt><dd>{minor !== undefined
                ? formatMinorUnits(minor, currency || undefined, tools.locale) : currency || '—'}</dd>
            </dl>
            <label className="field">{t('complaintReference')}<input value={draft.reference}
              onChange={(event) => change('reference', event.target.value)} /></label>
          </>}
        </fieldset>
        {error && <Feedback>{error}</Feedback>}
        {busy && <p role="status">{t('loading')}</p>}
        <div className="actions">
          {step > 0 && !draft.serverId && <button type="button" className="secondary" disabled={busy}
            onClick={() => move(step - 1)}>{t('complaintBack')}</button>}
          <button type="submit" disabled={busy}>{t(step === steps.length - 1 ? 'complaintSubmit' : 'complaintNext')}</button>
        </div>
      </form>
    </section>
  </Locale.Provider>;
}
