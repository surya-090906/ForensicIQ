import { useState } from 'react';
import { getTimeline } from '../api';
import type { TimelineEvent } from '../api';
import { CaseDate, EmptyState, LoadGate, useLoad } from '../ui';

function hasUnknownOffset(event: TimelineEvent): boolean {
  return event.utc === null || event.offset === 'unknown';
}

export function TimelineView({ token, caseId }: { token: string; caseId: string }) {
  const [reload, setReload] = useState(0);
  const result = useLoad(
    (signal) => getTimeline(token, caseId, signal),
    [token, caseId, reload],
  );

  return (
    <LoadGate
      result={result}
      label="Loading timeline…"
      rows={4}
      retryLabel="Retry timeline"
      onRetry={() => setReload((version) => version + 1)}
    >
      {(timeline) => {
        if (timeline.events.length === 0) {
          return (
            <EmptyState
              title="No timeline events for this case."
              hint="Ingested timestamps appear here in the order returned by the API."
            />
          );
        }
        return (
          <>
            <p className="view-note">
              Events are shown in server order. Unknown-offset events are not compared or ordered against
              known ones, and no local-time value is inferred.
            </p>
            <ul className="timeline-list">
              {timeline.events.map((event, index) => {
                const unknown = hasUnknownOffset(event);
                return (
                  <li className="timeline-item" key={`${event.evidence_id}:${event.observation_id}:${event.locator}:${index}`}>
                    <div className="timeline-when">
                      {event.utc ? (
                        <>
                          <CaseDate value={event.utc} includeTime />
                          <span className="muted">UTC</span>
                        </>
                      ) : null}
                      <span className={`badge${unknown ? ' badge-unknown' : ''}`}>
                        {unknown ? 'offset unknown' : `offset ${event.offset}`}
                      </span>
                    </div>
                    <p className="timeline-raw">Raw: <span>{event.raw}</span></p>
                    <p className="result-meta">
                      Precision <span className="badge">{event.precision}</span>
                      <span className="meta-separator">·</span>
                      Evidence <code>{event.evidence_id}</code>
                      <span className="meta-separator">·</span>
                      Locator <code>{event.locator}</code>
                      <span className="meta-separator">·</span>
                      Observation <code>{event.observation_id}</code>
                    </p>
                  </li>
                );
              })}
            </ul>
          </>
        );
      }}
    </LoadGate>
  );
}
