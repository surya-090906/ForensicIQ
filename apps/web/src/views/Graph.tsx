import { useState } from 'react';
import { getGraph } from '../api';
import { EmptyState, LoadGate, useLoad } from '../ui';

export function GraphView({ token, caseId }: { token: string; caseId: string }) {
  const [reload, setReload] = useState(0);
  const result = useLoad(
    (signal) => getGraph(token, caseId, signal),
    [token, caseId, reload],
  );

  return (
    <LoadGate
      result={result}
      label="Loading graph…"
      rows={4}
      retryLabel="Retry graph"
      onRetry={() => setReload((version) => version + 1)}
    >
      {(graph) => {
        if (graph.nodes.length === 0) {
          return (
            <EmptyState
              title="No graph nodes for this case."
              hint="Ingest evidence with extractable identifiers to populate the source-linked graph."
            />
          );
        }
        const evidenceNodes = graph.nodes.filter((node) => node.kind === 'evidence');
        const identifierNodes = graph.nodes.filter((node) => node.kind === 'identifier');
        const labels = new Map(graph.nodes.map((node) => [node.id, node.label]));

        return (
          <>
            <p className="view-note">
              Source-linked leads only. Shared identifiers are flagged but never merged into one person.
            </p>
            <div className="graph-groups">
              <section className="graph-group" aria-labelledby="graph-evidence-heading">
                <h3 id="graph-evidence-heading">Evidence nodes ({evidenceNodes.length})</h3>
                {evidenceNodes.length === 0 ? (
                  <p className="muted">No evidence nodes.</p>
                ) : (
                  <ul className="graph-list">
                    {evidenceNodes.map((node) => {
                      const links = graph.edges.filter((edge) => edge.source === node.id);
                      return (
                        <li className="graph-node" key={node.id}>
                          <p className="node-label">{node.label}</p>
                          <p className="node-id"><code>{node.id}</code></p>
                          {links.length === 0 ? (
                            <p className="muted graph-empty">No extracted identifiers link to this evidence.</p>
                          ) : (
                            <ul className="link-list">
                              {links.map((edge, index) => (
                                <li key={`${edge.target}:${edge.locator}:${index}`}>
                                  Identifier <code>{labels.get(edge.target) ?? edge.target}</code>
                                  <span className="meta-separator">·</span>
                                  Locator <code>{edge.locator}</code>
                                  <span className="meta-separator">·</span>
                                  Observation <code>{edge.observation_id}</code>
                                </li>
                              ))}
                            </ul>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
              <section className="graph-group" aria-labelledby="graph-identifier-heading">
                <h3 id="graph-identifier-heading">Identifier nodes ({identifierNodes.length})</h3>
                {identifierNodes.length === 0 ? (
                  <p className="muted">No identifier nodes.</p>
                ) : (
                  <ul className="graph-list">
                    {identifierNodes.map((node) => {
                      const links = graph.edges.filter((edge) => edge.target === node.id);
                      return (
                        <li className="graph-node" key={node.id}>
                          <div className="node-head">
                            <p className="node-label">{node.label}</p>
                            {node.shared && (
                              <span className="badge badge-shared">shared lead - not proof of same person</span>
                            )}
                          </div>
                          <p className="node-id"><code>{node.id}</code></p>
                          {links.length === 0 ? (
                            <p className="muted graph-empty">No evidence links recorded for this identifier.</p>
                          ) : (
                            <ul className="link-list">
                              {links.map((edge, index) => (
                                <li key={`${edge.source}:${edge.locator}:${index}`}>
                                  Evidence <code>{labels.get(edge.source) ?? edge.source}</code>
                                  <span className="meta-separator">·</span>
                                  Locator <code>{edge.locator}</code>
                                  <span className="meta-separator">·</span>
                                  Observation <code>{edge.observation_id}</code>
                                </li>
                              ))}
                            </ul>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </div>
          </>
        );
      }}
    </LoadGate>
  );
}
