import { useEffect, useRef, useState } from 'react';
import { useLocale } from '../i18n/context';
import type { Page } from '../shell/routes';
import { tourStops } from './tour';

export function DemoTour({ onNavigate, onDismiss, victimAvailable }: {
  onNavigate: (page: Page) => void; onDismiss: () => void; victimAvailable: boolean;
}) {
  const { t } = useLocale();
  const [index, setIndex] = useState(0);
  const [open, setOpen] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (open) heading.current?.focus();
  }, [open, index]);

  if (!open) return <button className="secondary demo-tour-launch" type="button" onClick={() => {
    setOpen(true);
    onNavigate('home');
  }}>Start demo tour</button>;

  const stop = tourStops[index];
  function visit(next: number) {
    setIndex(next);
    onNavigate(tourStops[next].pages[0]);
  }

  return <aside className="panel demo-tour" aria-labelledby="demo-tour-heading" onKeyDown={(event) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onDismiss();
    }
  }}>
    <h2 id="demo-tour-heading" ref={heading} tabIndex={-1}>Demo tour · {index + 1} of {tourStops.length}</h2>
    <p>{stop.copy}</p>
    <div className="demo-actions">
      {stop.pages.map((page) => <button className="secondary" key={page} type="button"
        onClick={() => onNavigate(page)}>{page === 'victimList' ? 'Victim portal' : t(page)}</button>)}
    </div>
    {stop.pages[0] === 'victimList' && !victimAvailable && <p>A victim token is required to open demo complaints.</p>}
    <div className="demo-actions">
      <button className="secondary" type="button" disabled={index === 0} onClick={() => visit(index - 1)}>Back</button>
      {index < tourStops.length - 1 && <button type="button" onClick={() => visit(index + 1)}>Next</button>}
      <button className="secondary" type="button" onClick={onDismiss}>{index === tourStops.length - 1 ? 'Finish tour' : 'Dismiss tour'}</button>
    </div>
  </aside>;
}
