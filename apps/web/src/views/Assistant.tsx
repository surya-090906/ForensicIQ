import { useEffect, useRef, useState } from 'react';
import type { FormEvent, RefObject } from 'react';
import { ApiError, askCase } from '../api';
import type { Answer } from '../api';
import { useLocale } from '../i18n/context';
import type { Message } from '../i18n/messages';
import { href, searchHref, sourceHref } from '../shell/routes';
import type { CasePage } from '../shell/routes';
import { voiceCommand } from '../shell/voiceCommands';
import { useVoice } from '../shell/useVoice';
import { AssistantMark } from '../shell/BrandMarks';

const limit = 500;

type Turn = { question: string; reply?: Answer; error?: Message };

export function Assistant({ token, caseId, visible, docked, voiceRequest, handledVoiceRequest, voiceEnabled, speechLocale, onClose, onNavigate }: {
  token: string; caseId?: string; visible: boolean; docked: boolean; voiceRequest: number;
  handledVoiceRequest: RefObject<number>;
  voiceEnabled: boolean; speechLocale: string;
  onClose: () => void; onNavigate: (page: CasePage) => void;
}) {
  const { t, number } = useLocale();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const questionInput = useRef<HTMLTextAreaElement>(null);
  const transcript = useRef<HTMLOListElement>(null);

  const voice = useVoice(speechLocale, (text) => {
    const command = voiceCommand(text);
    if (command && caseId) {
      onClose();
      onNavigate(command);
    } else {
      setQuestion((previous) => Array.from([previous.trim(), text].filter(Boolean).join(' ')).slice(0, limit).join(''));
      questionInput.current?.focus();
    }
  });

  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => { if (!visible || !voiceEnabled) voice.stop(); }, [visible, voiceEnabled, speechLocale]);
  useEffect(() => {
    if (voiceRequest === handledVoiceRequest.current || !visible) return;
    const start = window.setTimeout(() => {
      handledVoiceRequest.current = voiceRequest;
      if (voiceEnabled && token && caseId && voice.canDictate) voice.dictate();
    }, 0);
    return () => window.clearTimeout(start);
  }, [visible, voiceRequest]);
  useEffect(() => {
    if (visible && transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight;
  }, [visible, turns]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = question.trim();
    if (!caseId || !text || pending.current || Array.from(text).length > limit) return;
    const controller = new AbortController();
    pending.current = controller;
    setTurns((previous) => [...previous, { question: text }]);
    setQuestion('');
    setBusy(true);
    let result: Turn;
    try {
      result = { question: text, reply: await askCase(token, caseId, text, controller.signal) };
    } catch (error) {
      const forbidden = error instanceof ApiError && [401, 403, 404].includes(error.status ?? 0);
      result = { question: text, error: forbidden ? 'forbidden' : 'failed' };
    }
    if (!controller.signal.aborted) {
      setTurns((previous) => [...previous.slice(0, -1), result]);
      setBusy(false);
    }
    pending.current = null;
  }

  return <section className="assistant-content" aria-label={t('assistant')}>
    <div className="shell-heading">
      <div className="assistant-title">
        <span className="assistant-avatar"><AssistantMark /></span>
        {docked ? <h2>{t('assistant')}</h2> : <h1>{t('assistant')}</h1>}
      </div>
      {docked && <button className="secondary" onClick={onClose}>{t('close')}</button>}
    </div>
    <p className="assistant-notice">{t('draftNotice')}</p>
    {!token || !caseId ? <p><a href={href('cases')} onClick={onClose}>{t('pickCase')}</a></p> : <>
      {turns.length === 0 && <p className="muted">{t('assistantEmpty')}</p>}
      <ol className="transcript" ref={transcript} role="log" aria-label={t('assistant')}>
        {turns.map((turn, index) => <li key={index}>
          <p className="chat-question">{turn.question}</p>
          <div className="assistant-reply">
            <span className="assistant-avatar"><AssistantMark /></span>
            <div className="chat-answer">
              {turn.error ? <p role="alert">{t(turn.error)}</p> : turn.reply ? <>
                <strong className="badge">{t(turn.reply.mode)}</strong>
                {turn.reply.mode === 'model' && (turn.reply.answer
                  ? <p className="answer-text">{turn.reply.answer}</p>
                  : <p>{t('noAnswer')}</p>)}
                {turn.reply.fallback_reason && <p className="muted">{t(turn.reply.fallback_reason)}</p>}
                {turn.reply.citations.length ? <>
                  <h3>{t('citations')}</h3>
                  <ul>{turn.reply.citations.map((citation) => <li key={citation.observation_id}>
                    <a href={sourceHref(caseId, citation.evidence_id, citation.observation_id)} onClick={onClose}>
                      {t('evidence')} {citation.evidence_id.slice(0, 8)} · {citation.locator}
                    </a>
                    {' · '}
                    <a href={searchHref(caseId, turn.question)} onClick={onClose}>{t('searchValue')}</a>
                  </li>)}</ul>
                </> : <p className="muted">{t('noSources')}</p>}
                {voiceEnabled && turn.reply.answer && voice.canRead && <button className="secondary"
                  onClick={() => voice.read(turn.reply?.answer ?? '')}>{t('speak')}</button>}
              </> : <p role="status">{t('drafting')}</p>}
            </div>
          </div>
        </li>)}
      </ol>
      {voiceEnabled && voice.reading && <button className="secondary" onClick={voice.stopReading}>{t('stop')}</button>}
      {voiceEnabled && !voice.canRead && turns.some((turn) => turn.reply?.answer) && <p className="muted">{t('speechUnavailable')}</p>}
      <form onSubmit={submit}>
        <div className="field">
          <label htmlFor="assistant-question">{t('question')}</label>
          <textarea id="assistant-question" ref={questionInput} value={question} aria-describedby="question-count"
            onChange={(event) => setQuestion(Array.from(event.target.value).slice(0, limit).join(''))} />
          <span id="question-count" className="muted">{number(Array.from(question).length)} / {number(limit)}</span>
        </div>
        <div className="assistant-controls">
          <button disabled={busy || !question.trim()}>{t('send')}</button>
          {voiceEnabled && voice.canDictate && <button type="button" className="secondary" onClick={voice.dictate}>
            {t(voice.listening ? 'stop' : 'voice')}
          </button>}
        </div>
        <p className="muted" aria-live="polite">
          {voiceEnabled && (voice.listening ? t('listening') : voice.notice ? t(voice.notice) : !voice.canDictate ? t('voiceUnavailable') : '')}
        </p>
      </form>
    </>}
  </section>;
}
