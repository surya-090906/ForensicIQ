import { Fragment, useEffect, useLayoutEffect, useRef } from 'react';
import type { MouseEvent } from 'react';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import 'lenis/dist/lenis.css';
import { usePublicLocale } from '../i18n/publicMessages';
import { href } from '../shell/routes';
import { Backdrop, Brand, LanguagePicker, SafetyFooter, useReducedMotion } from './PublicParts';
import type { LanguageProps } from './PublicParts';
import { evidenceScene } from './evidenceScene';
import './welcome.css';

gsap.registerPlugin(ScrollTrigger);

const sections = [
  ['story', 'landingStory'], ['capabilities', 'landingCapabilities'], ['workflow', 'landingWorkflow'],
] as const;
const beats = [
  ['01', 'landingBeat1', 'landingBeat1Body'],
  ['02', 'landingBeat2', 'landingBeat2Body'],
  ['03', 'landingBeat3', 'landingBeat3Body'],
] as const;
const capabilities = [
  ['landingPassport', 'landingPassportBody', 'M8 4h16l8 8v24H8ZM24 4v9h8M14 20h12m-12 7h9'],
  ['landingGraph', 'landingGraphBody', 'M9 10 30 20 12 32 9 10M5 10a4 4 0 1 0 8 0 4 4 0 1 0-8 0m21 10a4 4 0 1 0 8 0 4 4 0 1 0-8 0m-18 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0'],
  ['landingTimeline', 'landingTimelineBody', 'M4 20h32M10 13v14m10-17v20m10-17v14M8 8h5m4 26h6m5-26h4'],
  ['landingClaims', 'landingClaimsBody', 'M9 5h22v30H9ZM14 12h12m-12 6h9m-9 8 4 4 8-8'],
  ['landingAudit', 'landingAuditBody', 'M6 6h11v11H6Zm17 17h11v11H23ZM12 12l16 16M23 6h11v11H23M6 23h11v11H6'],
  ['landingVictim', 'landingVictimBody', 'M20 4 34 10v10c0 8-7 12-14 16C13 32 6 28 6 20V10Zm0 8v14m-7-7h14'],
] as const;
const workflow = [
  ['landingIntake', 'landingIntakeBody'], ['landingTrace', 'landingTraceBody'], ['landingReview', 'landingReviewBody'],
] as const;

export default function Welcome({ onLanguage, onPlayDemo }: LanguageProps & { onPlayDemo: () => void }) {
  const { t } = usePublicLocale();
  const reduced = useReducedMotion();
  const unknown = t('landingUnknown');
  const root = useRef<HTMLDivElement>(null);
  const story = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLUListElement>(null);
  const lenisRef = useRef<Lenis | null>(null);
  const pin = useRef<ScrollTrigger | null>(null);

  useLayoutEffect(() => {
    const element = root.current!;
    const hero = story.current!;
    const sticky = stage.current!;
    const surface = canvas.current!;
    const draw = evidenceScene(surface, unknown, reduced);
    const state = { progress: reduced ? 1 : 0 };
    let visible = true;
    let pointerX = 0;
    let pointerY = 0;
    let x = 0;
    let y = 0;
    let clock = 0;
    const render = () => draw?.(state.progress, x, y, clock);
    const resize = new ResizeObserver(render);
    resize.observe(surface);
    window.addEventListener('resize', render);
    render();

    if (reduced) return () => {
      resize.disconnect();
      window.removeEventListener('resize', render);
    };

    const lenis = new Lenis({ lerp: 0.09 });
    lenisRef.current = lenis;
    lenis.on('scroll', ScrollTrigger.update);
    gsap.ticker.lagSmoothing(0);
    const tick = (time: number, delta: number) => {
      lenis.raf(time * 1000);
      if (!visible) return;
      x = Math.abs(x - pointerX) < 0.001 ? pointerX : x + (pointerX - x) * 0.09;
      y = Math.abs(y - pointerY) < 0.001 ? pointerY : y + (pointerY - y) * 0.09;
      clock += Math.min(delta, 32) / 1000;
      render();
    };
    gsap.ticker.add(tick);
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; });
    observer.observe(sticky);

    const point = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse' && event.pointerType !== 'pen') return;
      const box = sticky.getBoundingClientRect();
      pointerX = ((event.clientX - box.left) / box.width - 0.5) * 2;
      pointerY = ((event.clientY - box.top) / box.height - 0.5) * 2;
    };
    const resetPointer = () => { pointerX = 0; pointerY = 0; };
    sticky.addEventListener('pointermove', point);
    sticky.addEventListener('pointerleave', resetPointer);
    const media = gsap.matchMedia();
    const context = gsap.context(() => {
      gsap.fromTo('.hero-entrance', { opacity: 0, y: 60, filter: 'blur(18px)' }, {
        opacity: 1, y: 0, filter: 'blur(0px)', duration: 0.9, stagger: 0.08, ease: 'expo.out',
      });
      const trigger = { trigger: hero, start: 'top top', end: 'bottom bottom', scrub: 0.7 };
      gsap.to(state, { progress: 1, ease: 'none', onUpdate: render, scrollTrigger: trigger });
      const captions = gsap.timeline({ scrollTrigger: trigger });
      captions.to('.hero-copy', { y: -64, autoAlpha: 0, duration: 0.12, ease: 'power3.inOut' }, 0.035);
      gsap.utils.toArray<HTMLElement>('.hero-beat').forEach((beat, index) => {
        const start = [0.22, 0.47, 0.72][index];
        captions.fromTo(beat, { y: 22, opacity: 0 }, { y: 0, opacity: 1, duration: 0.08, ease: 'power3.inOut' }, start - 0.04);
        if (index < 2) captions.to(beat, { y: -18, opacity: 0, duration: 0.06, ease: 'power3.inOut' }, start + 0.13);
      });
      captions.to({}, { duration: 0.2 }, 0.8);
      gsap.fromTo('.statement-word', { opacity: 0.12 }, {
        opacity: 1, stagger: 0.08, ease: 'power3.inOut',
        scrollTrigger: { trigger: '.landing-statement', start: 'top 84%', end: 'center 55%', scrub: 0.7 },
      });
      gsap.fromTo('.workflow-line', { strokeDashoffset: 1 }, {
        strokeDashoffset: 0, ease: 'power3.inOut',
        scrollTrigger: { trigger: '.landing-workflow', start: 'top 75%', end: 'center 60%', scrub: 0.7 },
      });
      media.add('(min-width: 900px) and (min-height: 640px)', () => {
        const viewport = strip.current!;
        const list = track.current!;
        const distance = () => Math.max(0, list.scrollWidth - viewport.clientWidth);
        const tween = gsap.to(list, {
          x: () => -distance(), ease: 'power3.inOut',
          scrollTrigger: { trigger: viewport, start: 'center center', end: () => `+=${distance()}`,
            scrub: 0.7, pin: true, invalidateOnRefresh: true },
        });
        pin.current = tween.scrollTrigger ?? null;
        return () => { pin.current = null; };
      });
    }, element);

    return () => {
      observer.disconnect();
      resize.disconnect();
      window.removeEventListener('resize', render);
      sticky.removeEventListener('pointermove', point);
      sticky.removeEventListener('pointerleave', resetPointer);
      gsap.ticker.remove(tick);
      media.revert();
      context.revert();
      lenis.destroy();
      lenisRef.current = null;
      gsap.ticker.lagSmoothing(500, 33);
    };
  }, [reduced, unknown]);

  useEffect(() => {
    const section = new URLSearchParams(window.location.hash.split('?')[1]).get('section');
    const target = sections.find(([id]) => id === section);
    if (target) document.getElementById(target[0])?.scrollIntoView();
    else window.scrollTo(0, 0);
  }, []);

  function goToSection(event: MouseEvent<HTMLAnchorElement>, id: string) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const target = document.getElementById(id);
    if (!target) return;
    event.preventDefault();
    target.focus({ preventScroll: true });
    if (lenisRef.current) lenisRef.current.scrollTo(target, { offset: id === 'story' ? 0 : -130 });
    else target.scrollIntoView();
  }

  return <div className="public-site welcome" ref={root}>
    <header className="welcome-header">
      <nav className="welcome-nav" aria-label={t('navigation')}>
        <Brand />
        <div className="welcome-sections">
          {sections.map(([id, label]) => <a key={id} href={`${href('welcome')}?section=${id}`}
            onClick={(event) => goToSection(event, id)}>{t(label)}</a>)}
        </div>
        <div className="welcome-actions">
          <LanguagePicker onLanguage={onLanguage} />
          <a className="public-text-link" href={href('signin')}>{t('signin')}</a>
          <a className="public-button" href={href('signup')}>{t('signup')}</a>
        </div>
      </nav>
    </header>

    <main>
      <section id="story" className="hero-story" ref={story} tabIndex={-1} aria-labelledby="welcome-title">
        <div className="hero-stage" ref={stage}>
          <canvas ref={canvas} aria-hidden="true" />
          <div className="hero-copy">
            <h1 id="welcome-title"><span className="hero-entrance">{t('landingTitle1')}</span>
              <span className="hero-entrance">{t('landingTitle2')}</span></h1>
            <p className="hero-entrance">{t('landingIntro')}</p>
            <button className="public-button public-secondary hero-entrance hero-demo" type="button" onClick={onPlayDemo}>{t('playDemo')}</button>
            <p className="hero-entrance hero-scroll"><span aria-hidden="true">↓</span> {t('landingScroll')}</p>
          </div>
          <ol className="hero-beats">
            {beats.map(([number, title, body]) => <li className="hero-beat" key={number}>
              <span className="beat-number" aria-hidden="true">{number}</span>
              <h2>{t(title)}</h2>
              <p>{t(body)}</p>
            </li>)}
          </ol>
        </div>
      </section>

      <section className="landing-statement">
        <h2>{t('landingStatement').split(' ').map((word, index) => <Fragment key={index}>
          {index > 0 && ' '}<span className="statement-word">{word}</span>
        </Fragment>)}</h2>
      </section>

      <section id="capabilities" className="landing-capabilities" tabIndex={-1} aria-labelledby="capabilities-title">
        <div className="landing-inner"><h2 id="capabilities-title">{t('landingCapabilities')}</h2></div>
        <div className="capability-strip" ref={strip}>
          <ul className="capability-track" ref={track}>
            {capabilities.map(([title, body, path]) => <li className="capability-card" key={title}>
              <svg viewBox="0 0 40 40" aria-hidden="true"><path d={path} /></svg>
              <h3>{t(title)}</h3><p>{t(body)}</p>
              {title === 'landingVictim' && <div className="capability-links" onFocus={() => {
                const trigger = pin.current;
                if (trigger && trigger.progress < 1) lenisRef.current?.scrollTo(trigger.end, { immediate: true });
              }}>
                <a href="tel:1930">1930</a>
                <a href="https://cybercrime.gov.in/">cybercrime.gov.in</a>
              </div>}
            </li>)}
          </ul>
        </div>
      </section>

      <section id="workflow" className="landing-workflow landing-inner" tabIndex={-1} aria-labelledby="workflow-title">
        <h2 id="workflow-title">{t('landingWorkflow')}</h2>
        <svg className="workflow-route" viewBox="0 0 960 112" preserveAspectRatio="none" aria-hidden="true">
          <path className="workflow-base" d="M12 80 C180 80 130 22 300 22 S470 80 616 80 S780 22 948 22" />
          <path className="workflow-line" pathLength="1" strokeDasharray="1 1"
            d="M12 80 C180 80 130 22 300 22 S470 80 616 80 S780 22 948 22" />
        </svg>
        <ol className="workflow-steps">
          {workflow.map(([title, body]) => <li key={title}><h3>{t(title)}</h3><p>{t(body)}</p></li>)}
        </ol>
      </section>

      <ul className="landing-facts">
        <li>{t('landingLanguageFact')}</li><li>{t('landingSourceFact')}</li><li>{t('landingHumanFact')}</li>
      </ul>

      <section className="landing-closing">
        <Backdrop src="/media/landing-3.mp4" />
        <div className="closing-content">
          <h2>{t('landingClosing')}</h2><p>{t('landingClosingBody')}</p>
          <div className="closing-actions">
            <a className="public-button" href={href('signup')}>{t('signup')}</a>
            <a className="public-button public-secondary" href={href('home')}>{t('home')}</a>
          </div>
        </div>
      </section>
    </main>
    <SafetyFooter />
  </div>;
}
