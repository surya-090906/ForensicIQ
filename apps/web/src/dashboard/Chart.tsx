import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import { useLocale } from '../i18n/context';
import { EmptyState } from '../ui';
import type { Filters, Selection } from './dashboardLogic';

export type Mark = {
  label: string;
  display: string;
  size: number;
  selection: Selection;
  tone?: number;
};

export type Group = { label?: string; selection?: Selection; marks: Mark[] };
type ChartKind = 'bars' | 'donut' | 'timeline';
const tones = ['--accent', '--info', '--success', '--warning', '--ink-secondary'];

function sameSelection(filters: Filters, selection: Selection) {
  return filters[selection.dimension] === selection.value;
}

export function Chart({ title, note, groups, filters, onSelect, action, showAction = false, kind = 'bars' }: {
  title: string; note?: string; groups: Group[]; filters: Filters; onSelect: (selection: Selection) => void;
  action: ReactNode; showAction?: boolean; kind?: ChartKind;
}) {
  const { t, number } = useLocale();
  const id = useId();
  const [table, setTable] = useState(false);
  const [tooltip, setTooltip] = useState('');
  const marks = groups.flatMap((group) => group.marks);
  const max = Math.max(1, ...groups.map((group) => group.marks.reduce((sum, mark) => sum + mark.size, 0)));

  function controls(mark: Mark, group?: string) {
    const name = [group, mark.label, mark.display].filter(Boolean).join(' · ');
    return {
      'aria-label': name,
      'aria-pressed': sameSelection(filters, mark.selection),
      onClick: () => onSelect(mark.selection),
      onFocus: () => setTooltip(name),
      onBlur: () => setTooltip(''),
      onMouseEnter: () => setTooltip(name),
      onMouseLeave: () => setTooltip(''),
    };
  }

  function svgControls(mark: Mark, group?: string) {
    const props = controls(mark, group);
    return { ...props, role: 'button', tabIndex: 0,
      onKeyDown: (event: React.KeyboardEvent) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          props.onClick();
        }
      } };
  }

  function label(mark: Mark, group?: string, slice?: number) {
    return <button type="button" className="report-mark" key={mark.selection.value} {...controls(mark, group)}>
      <span className="report-key" style={{ backgroundColor: color(mark) }} />
      <span>{slice === undefined ? mark.label : <><span aria-hidden="true">{number(slice)}. </span>{mark.label}</>}</span>
      <strong>{mark.display}</strong>
    </button>;
  }

  const color = (mark: Mark) => 'var(' + tones[(mark.tone ?? 0) % tones.length] + ')';
  const description = note ?? t('reportUnsupported');
  const svgText = (label: string) => <><title>{label}</title><desc>{description}</desc></>;

  function bars(group: Group) {
    const total = group.marks.reduce((sum, mark) => sum + mark.size, 0);
    let start = 0;
    return <div key={group.selection?.value ?? group.marks[0].selection.value} className="report-bar-group">
      {group.selection
        ? <button type="button" className="secondary report-rule" aria-pressed={sameSelection(filters, group.selection)}
            onClick={() => group.selection && onSelect(group.selection)}>{group.label}</button>
        : group.label && <h3>{group.label}</h3>}
      <svg className="report-bar" role="group" aria-label={group.label ?? group.marks[0].label}
          viewBox="0 0 300 44" preserveAspectRatio="none">
        {svgText(group.label ?? group.marks[0].label)}
        <rect x="0" y="16" width="300" height="12" rx="3" fill="var(--accent-tint)" />
        {group.marks.map((mark) => {
          const width = mark.size / max * 300;
          const x = start;
          start += width;
          return width > 0 && <g key={mark.selection.value} className="report-svg-mark" {...svgControls(mark, group.label)}>
            <rect x={x} width={Math.min(300 - x, Math.max(1, width))} height="44" fill="transparent" />
            <rect x={x} y="16" width={Math.min(300 - x, Math.max(1, width))} height="12" fill={color(mark)}
              stroke={total && group.marks.length > 1 ? 'var(--surface)' : 'none'} />
          </g>;
        })}
      </svg>
      <div className="report-mark-list">{group.marks.map((mark) => label(mark, group.label))}</div>
    </div>;
  }

  function donut() {
    const total = marks.reduce((sum, mark) => sum + mark.size, 0);
    let offset = 0;
    return <div className="report-donut">
      <svg viewBox="0 0 180 180" role="group" aria-label={title}>
        {svgText(title)}
        {marks.map((mark, index) => {
          const length = mark.size / total * 100;
          const start = offset;
          offset += length;
          const angle = (start + length / 2) * Math.PI / 50;
          return <g key={mark.selection.value} className="report-svg-mark" {...svgControls(mark)}>
            <circle cx="90" cy="90" r="58" pathLength="100" fill="none" stroke={color(mark)} strokeWidth="44"
              strokeDasharray={Math.max(0, length - (marks.length > 1 ? Math.min(0.6, length / 3) : 0)) + ' 100'}
              strokeDashoffset={-start} transform="rotate(-90 90 90)" />
            {length >= 5 && <text x={90 + 58 * Math.sin(angle)} y={90 - 58 * Math.cos(angle)}
              textAnchor="middle" dominantBaseline="central" aria-hidden="true" pointerEvents="none"
              fill="var(--surface)" fontSize="13" fontWeight="700">{number(index + 1)}</text>}
          </g>;
        })}
      </svg>
      <div className="report-mark-list">{marks.map((mark, index) => label(mark, undefined, index + 1))}</div>
    </div>;
  }

  function timeline() {
    const dated = marks.filter((mark) => mark.selection.value);
    const unknown = marks.find((mark) => mark.selection.value === '');
    const months = dated.map((mark) => Date.parse(mark.selection.value + '-01T00:00:00Z'));
    const first = months[0];
    const last = months.at(-1) ?? first;
    const datedMax = Math.max(1, ...dated.map((mark) => mark.size));
    return <>
      {dated.length > 0 && <>
        <svg className="report-time" viewBox="0 0 360 126" role="group" aria-label={title}>
          {svgText(title)}
          <path d="M 8 114 H 352" stroke="var(--border-strong)" />
          {dated.map((mark, index) => {
            const x = first === last ? 180 : 24 + 312 * (months[index] - first) / (last - first);
            const height = 102 * mark.size / datedMax;
            const width = Math.min(26, 280 / dated.length);
            return <g key={mark.selection.value} className="report-svg-mark" {...svgControls(mark)}>
              <rect x={x - width / 2} y={114 - Math.max(height, 44)} width={width} height={Math.max(height, 44)} fill="transparent" />
              <rect x={x - width / 2} y={114 - height} width={width} height={height} fill={color(mark)} />
            </g>;
          })}
        </svg>
        <div className="report-axis"><span>{dated[0].label}</span>{first !== last && <span>{dated.at(-1)?.label}</span>}</div>
        <div className="report-mark-list">{dated.map((mark) => label(mark))}</div>
      </>}
      {unknown && <div className="report-unknown">{bars({ marks: [unknown] })}</div>}
    </>;
  }

  return <section className="panel report-chart" aria-labelledby={id}>
    <header className="report-chart-header">
      <h2 id={id}>{title}</h2>
      {marks.length > 0 && <button className="secondary" type="button" aria-expanded={table}
        aria-controls={id + '-table'} onClick={() => { setTooltip(''); setTable(!table); }}>
        {t(table ? 'reportAsChart' : 'reportAsTable')}
      </button>}
    </header>
    {note && <p className="report-note">{note}</p>}
    {marks.length === 0 ? <><EmptyState title={t('reportNoMatches')} />{action}</>
      : <>
        <div className="report-tooltip" role="tooltip" hidden={!tooltip || table}>{tooltip}</div>
        <div hidden={table} className="report-plot">
          {kind === 'donut' ? donut() : kind === 'timeline' ? timeline() : groups.map(bars)}
        </div>
        <table hidden={!table} id={id + '-table'} className="report-table report-chart-table" aria-label={title}>
          <thead><tr><th scope="col">{t('reportCategory')}</th><th scope="col">{t('reportValue')}</th></tr></thead>
          <tbody>{groups.flatMap((group) => group.marks.map((mark) =>
            <tr key={mark.selection.value}><th scope="row"><button type="button" className="secondary" {...controls(mark, group.label)}>
              {[group.label, mark.label].filter(Boolean).join(' · ')}
            </button></th><td>{mark.display}</td></tr>))}</tbody>
        </table>
        {showAction && action}
      </>}
  </section>;
}

