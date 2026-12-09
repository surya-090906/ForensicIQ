import { useEffect, useRef, useState } from 'react';
import type { Message } from '../i18n/messages';

type Recognition = EventTarget & {
  lang: string;
  processLocally?: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
};

type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};

export function useVoice(locale: string, onTranscript: (text: string) => void) {
  const browser: SpeechWindow = window;
  const Recognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
  const synthesis = browser.speechSynthesis;
  const recognition = useRef<Recognition | null>(null);
  const utterance = useRef<SpeechSynthesisUtterance | null>(null);
  const [listening, setListening] = useState(false);
  const [reading, setReading] = useState(false);
  const [notice, setNotice] = useState<Message>();
  // Require on-device recognition so the browser cannot send microphone audio to a service.
  const canDictate = Boolean(Recognition && 'processLocally' in Recognition.prototype);
  const [voice, setVoice] = useState<SpeechSynthesisVoice>();

  useEffect(() => {
    setListening(false);
    setReading(false);
    setNotice(undefined);
    const updateVoice = () => {
      const voices = synthesis?.getVoices().filter((item) => item.localService);
      setVoice(voices?.find((item) => item.lang === locale)
        ?? voices?.find((item) => item.lang.split('-')[0] === locale.split('-')[0]));
    };
    updateVoice();
    synthesis?.addEventListener('voiceschanged', updateVoice);
    return () => {
      synthesis?.removeEventListener('voiceschanged', updateVoice);
      const active = recognition.current;
      recognition.current = null;
      active?.abort();
      if (utterance.current) synthesis.cancel();
      utterance.current = null;
    };
  }, [Recognition, synthesis, locale]);

  function dictate() {
    if (recognition.current) {
      recognition.current.stop();
      return;
    }
    if (!Recognition || !canDictate) return;
    setNotice(undefined);
    const session = new Recognition();
    recognition.current = session;
    session.lang = locale;
    session.processLocally = true;
    session.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript.trim();
      if (recognition.current === session && transcript) onTranscript(transcript);
    };
    session.onerror = (event) => {
      if (recognition.current !== session) return;
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') setNotice('microphoneDenied');
      else if (event.error === 'language-not-supported') setNotice('voiceUnavailable');
      else if (event.error !== 'aborted') setNotice('dictationFailed');
    };
    session.onend = () => {
      if (recognition.current !== session) return;
      recognition.current = null;
      setListening(false);
    };
    try {
      session.start();
      setListening(true);
    } catch {
      recognition.current = null;
      setNotice('dictationFailed');
    }
  }

  function stopReading() {
    utterance.current = null;
    setReading(false);
    synthesis?.cancel();
  }

  function read(text: string) {
    if (!voice || !synthesis || !window.SpeechSynthesisUtterance) return;
    stopReading();
    setNotice(undefined);
    const speech = new SpeechSynthesisUtterance(text);
    speech.voice = voice;
    speech.lang = locale;
    utterance.current = speech;
    speech.onend = () => {
      if (utterance.current === speech) stopReading();
    };
    speech.onerror = () => {
      if (utterance.current !== speech) return;
      stopReading();
      setNotice('speechFailed');
    };
    setReading(true);
    synthesis.speak(speech);
  }

  function stop() {
    const active = recognition.current;
    recognition.current = null;
    active?.abort();
    setListening(false);
    if (utterance.current) stopReading();
  }

  return { dictate, listening, canDictate, read, reading, stopReading,
    canRead: Boolean(voice && window.SpeechSynthesisUtterance), notice, stop };
}
