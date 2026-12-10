import * as api from '../api';
import { caseSteps, demoPurpose, demoSteps, makeScenario, scenarios } from './data';

type Step = (signal: AbortSignal) => Promise<void | 'skipped'>;
type Evidence = Awaited<ReturnType<typeof api.getEvidence>>;

export function runDemo(session: api.DemoSession) {
  const { investigator_token: token, reviewer_token: reviewer, victim_token: victim } = session;
  const steps: Step[] = [async (signal) => {
    const current = await api.getDemoSession(signal);
    if (current.investigator_token !== token || current.reviewer_token !== reviewer || current.victim_token !== victim) {
      throw new Error('The API demo accounts changed. Reconnect with Use demo account.');
    }
    await api.listCases(reviewer, signal);
    if (victim) await api.listVictimComplaints(victim, signal);
  }];
  let firstCase: { id: string; evidenceId?: string; excludedEvidenceId?: string } | undefined;

  for (const scenario of scenarios) {
    const data = makeScenario(scenario);
    const evidence = new Map<string, Evidence>();
    const future = new Date(Date.now() + 7 * 86_400_000).toISOString();
    let caseId = '';
    let skip = false;
    let attemptedCreate = false;

    function file(filename: string) {
      const item = evidence.get(filename);
      if (!item) throw new Error(`Missing evidence ${filename}.`);
      return item;
    }

    function observation(filename: string, locator: string) {
      const entry = file(filename).observations.find((row) => row.locator === locator);
      if (!entry) throw new Error(`Missing observation ${filename} ${locator}.`);
      return entry.id;
    }

    const actions: Record<typeof caseSteps[number][0], Step> = {
      async create(signal) {
        const existing = (await api.listCases(token, signal)).find((item) => item.title === scenario.title);
        skip = Boolean(existing && (!attemptedCreate || existing.purpose !== demoPurpose));
        if (existing) caseId = existing.id;
        else {
          attemptedCreate = true;
          caseId = (await api.createCase(token, { title: scenario.title, purpose: demoPurpose }, signal)).id;
        }
        firstCase ??= { id: caseId };
        if (skip && firstCase.id === caseId) {
          const items = await api.listEvidence(token, caseId, signal);
          firstCase.evidenceId = items.find((item) => item.filename === 'receipt.csv')?.id;
          firstCase.excludedEvidenceId = items.find((item) => item.filename === 'receipt-copy.csv')?.id;
        }
        return skip ? 'skipped' : undefined;
      },
      async evidence(signal) {
        for (const input of data.files) {
          const content = typeof input.content === 'string' ? input.content : new Blob([input.content]);
          const item = await api.uploadEvidence(token, caseId, { ...input, content }, `rich-demo-v1-${caseId}-${input.filename}`, signal);
          evidence.set(input.filename, await api.getEvidence(token, caseId, item.id, signal));
        }
        if (firstCase?.id === caseId) {
          firstCase.evidenceId = file('receipt.csv').id;
          firstCase.excludedEvidenceId = file('receipt-copy.csv').id;
        }
      },
      async claims(signal) {
        const receipt = observation('receipt.csv', 'row:2');
        const copy = observation('receipt-copy.csv', 'row:2');
        const bank = observation('bank-statement.csv', 'row:2');
        const chat = observation('chat-notes.txt', 'line:2');
        const specs = [
          { proposition: `The receipt records INR 75000 for ${data.reference}.`, ids: [receipt, bank], kind: 'observation' },
          { proposition: 'The receipt displays the local time 10:15:00.', ids: [receipt], kind: 'observation' },
          { proposition: 'The bank statement records a debit of INR 75000.', ids: [bank], kind: 'observation' },
          { proposition: 'The shared documentation IP may warrant further review.', ids: [bank, chat], kind: 'inference' },
          { proposition: `The copied receipt contains the payment reference ${data.reference}.`, ids: [copy], kind: 'observation' },
        ] as const;
        let claims = await api.getClaims(token, caseId, signal);
        for (const { proposition, ids, kind } of specs) {
          if (claims.some((claim) => claim.proposition === proposition)) continue;
          await api.createClaim(token, caseId, { proposition, kind,
            sources: ids.map((observation_id) => ({ observation_id, role: 'supports' })) }, signal);
        }
        claims = await api.getClaims(token, caseId, signal);
        const timeClaim = claims.find((claim) => claim.proposition === specs[1].proposition);
        if (timeClaim?.status === 'draft' && timeClaim.sources.some((source) => source.observation_id === receipt && source.revision === 0)) {
          await api.correctObservation(token, caseId, receipt, {
            content: `Receipt records INR 75000 for ${data.reference}. Its local time is ${data.local} and the UTC offset is unknown.`,
            reason: 'Clarify the currency, reference and unknown offset in the synthetic receipt.',
          }, signal);
        }
        claims = await api.getClaims(token, caseId, signal);
        for (const spec of [specs[0], specs[2]]) {
          const claim = claims.find((item) => item.proposition === spec.proposition);
          if (!claim) throw new Error('A cited demo claim is missing.');
          if (claim.status === 'stale') {
            await api.revalidateClaim(token, caseId, claim.id, 'Checked the clarified receipt against the synthetic bank statement.', signal);
          }
          if (claim.status !== 'approved') {
            await api.reviewClaim(reviewer, caseId, claim.id, 'approve',
              'Checked that the cited synthetic records support the wording.', signal);
          }
        }
      },
      async ledger(signal) {
        const { transactions } = await api.getTransactions(token, caseId, signal);
        const byRef = new Map(transactions.filter((item) => item.provider === 'Synthetic Pay')
          .map((item) => [item.provider_reference, item]));
        for (const [index, spec] of data.ledger.entries()) {
          const sources = index === 0
            ? [observation('receipt.csv', 'row:2'), observation('receipt-copy.csv', 'row:2')]
            : [observation('bank-statement.csv', `row:${index + 2}`)];
          for (const observation_id of sources) {
            const current = byRef.get(spec.ref);
            if (current && (current.amount_minor !== BigInt(spec.amount) ||
              current.direction !== spec.direction || current.currency !== 'INR')) {
              throw new Error(`Existing transaction ${spec.ref} differs from the demo.`);
            }
            if (current?.sources.some((source) => source.observation_id === observation_id)) continue;
            byRef.set(spec.ref, await api.attachTransaction(token, caseId, {
              provider: 'Synthetic Pay', provider_reference: spec.ref, currency: 'INR',
              amount_minor: spec.amount, direction: spec.direction, observation_id,
            }, signal));
          }
        }
      },
      async recovery(signal) {
        const { transactions } = await api.getTransactions(token, caseId, signal);
        const recovery = await api.getRecovery(token, caseId, signal);
        for (const spec of [
          { ref: data.reference, kind: 'refund', field: 'refunded_minor', amount: 1500000, note: 'Synthetic refund confirmed.' },
          { ref: data.ledger[2].ref, kind: 'hold', field: 'held_minor', amount: 2500000, note: 'Synthetic hold remains active.' },
        ] as const) {
          const transaction = transactions.find((item) => item.provider === 'Synthetic Pay' && item.provider_reference === spec.ref);
          const row = recovery.transactions.find((item) => item.transaction_id === transaction?.id);
          if (!row || !transaction) throw new Error(`Missing recovery row for ${spec.ref}.`);
          if (row[spec.field] === BigInt(spec.amount)) continue;
          if (row[spec.field] !== 0n) throw new Error(`Existing allocation for ${spec.ref} differs from the demo.`);
          await api.allocateRecovery(token, caseId, transaction.id, {
            kind: spec.kind, amount_minor: spec.amount, reference_note: spec.note,
          }, signal);
        }
      },
      async tasks(signal) {
        const { items } = await api.listTasks(token, caseId, { status: '', assignee: '' }, signal);
        const specs: { input: api.TaskInput; action?: 'complete' | 'cancel' }[] = [
          { input: { title: 'Confirm receipt and copy hashes', detail: 'Priority: normal.' }, action: 'complete' },
          { input: { title: 'Request a third copy', detail: 'Superseded by the custody comparison.' }, action: 'cancel' },
          { input: { title: 'Check the active hold', detail: 'Confirm that the hold is still active.',
            due_at: '2000-01-01T00:00:00Z', assignee_id: 'demo-investigator' } },
          { input: { title: 'Review the corrected receipt time', detail: 'Confirm the local time and offset.',
            due_at: future, assignee_id: 'demo-reviewer' } },
          { input: { title: 'Identify an independent receipt source', detail: 'Record provenance for the next handover.' } },
        ];
        for (const { input, action } of specs) {
          const task = items.find((item) => item.title === input.title) ?? await api.createTask(token, caseId, input, signal);
          if (action && task.status === 'open') await api.transitionTask(token, caseId, task.id, action, signal);
        }
      },
      async requests(signal) {
        const { items } = await api.listRequests(token, caseId, signal);
        for (const recipient of [
          { name: 'Lattice Lantern Bank (fictional)', kind: 'bank', scope: `Synthetic settlement record for ${data.reference}.` },
          { name: 'Paper Kestrel Platform (fictional)', kind: 'platform', scope: 'Synthetic metadata for the chat contact.' },
        ] as const) {
          const request = items.find((item) => item.recipient_name === recipient.name)
            ?? await api.createRequest(token, caseId, {
              recipient_kind: recipient.kind, recipient_name: recipient.name, scope: recipient.scope,
              purpose: 'Demonstrate fictional evidence follow-up.',
              legal_authority: 'Synthetic training scenario for the local mock adapter.', due_at: future,
            }, signal);
          if (request.status === 'draft') {
            await api.transitionRequest(token, caseId, request.id, { action: 'submit' }, signal);
          }
          if (request.status === 'draft' || request.status === 'pending_approval') {
            await api.transitionRequest(reviewer, caseId, request.id, { action: 'decision', decision: 'approve',
              reason: 'Reviewed the fictional recipient and scope for the local mock exercise.' }, signal);
          }
          if (['draft', 'pending_approval', 'approved'].includes(request.status)) {
            await api.transitionRequest(token, caseId, request.id, { action: 'mock-send' }, signal);
          }
        }
      },
      async complaint(signal) {
        if (!victim || scenario !== scenarios[0]) return 'skipped';
        const { items } = await api.listVictimComplaints(victim, signal);
        const summary = `Synthetic training complaint for demo ${caseId}. Invented complainant ${scenario.name} reports a duplicated payment receipt.`;
        const complaint = items.find((item) => item.summary === summary)
          ?? await api.createComplaint(victim, { language: 'en', summary, incident_at_text: '2026-03-01 10:15 local time',
            amount_minor: 7500000n, currency: 'INR' }, signal);
        if (complaint.status === 'draft') await api.submitComplaint(victim, complaint.id, '', signal);
      },
      async verify(signal) {
        const receipt = file('receipt.csv').id;
        let after: number | null = 0;
        let hasDraft = false;
        while (!hasDraft && after !== null) {
          const page: api.AuditPage = await api.getAudit(token, caseId, signal, after, 200);
          hasDraft = page.events.some((event) => event.action === 'certificate.draft_generated' && event.target_id === receipt);
          after = page.next_after;
        }
        if (!hasDraft) await api.generateCertificateDraft(token, caseId, receipt, signal);
        await api.runWhatIf(token, caseId, {
          exclude_evidence_ids: [file('receipt-copy.csv').id], exclude_observation_ids: [],
        }, signal);
        const authenticity = await api.getAuthenticity(token, caseId, signal);
        if (!authenticity.items.some((item) => item.status === 'unresolved')) {
          throw new Error('The demo has no unresolved authenticity checks.');
        }
        const manifest = await api.getManifest(token, caseId, signal);
        await api.getHandover(token, caseId, signal);
        const audit = await api.verifyAudit(token, caseId, signal);
        if (!manifest.all_verified || !audit.valid) throw new Error('The manifest or audit trail failed integrity verification.');
      },
    };
    for (const [name] of caseSteps) {
      steps.push(async (signal) => {
        signal.throwIfAborted();
        return skip && name !== 'create' ? 'skipped' : actions[name](signal);
      });
    }
  }

  return {
    steps: demoSteps.map((step, index) => ({ ...step, execute: steps[index] })),
    firstCase: () => firstCase,
  };
}
