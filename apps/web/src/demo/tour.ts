// Related pages share a stop so the tour covers every destination in fifteen stops.
export const tourStops = [
  { pages: ['home'], copy: 'The dashboard summarizes what is recorded in the case.' },
  { pages: ['evidence'], copy: 'The evidence passport links observations to the original file, its hash and custody history.' },
  { pages: ['graph'], copy: 'A shared identifier is a lead that still needs verification.' },
  { pages: ['timeline'], copy: 'When the source omits the UTC offset, the timeline preserves that uncertainty.' },
  { pages: ['findings'], copy: 'A finding points to source evidence and leaves the verdict to human review.' },
  { pages: ['claims'], copy: 'Correcting a source can make cited claims stale until someone revalidates them.' },
  { pages: ['ledger', 'recovery'], copy: 'The ledger counts a duplicated receipt once, and only refunds count as recovered money.' },
  { pages: ['gaps', 'authenticity'], copy: 'Missing evidence and unresolved authenticity checks remain visible for investigation.' },
  { pages: ['what-if'], copy: 'Previewing an exclusion shows what changes while preserving the original evidence.' },
  { pages: ['audit', 'manifest'], copy: 'The audit and manifest verify recorded integrity and leave authenticity for review.' },
  { pages: ['tasks', 'requests'], copy: 'Tasks track follow-up, and demo requests stay in the mock adapter without filing anything with institutions.' },
  { pages: ['handover'], copy: 'The handover records work completed and questions still open.' },
  { pages: ['assistant'], copy: 'The model drafts answers from case material and humans decide what to rely on.' },
  { pages: ['playbooks'], copy: 'Playbooks offer investigation steps that you can adapt to the evidence.' },
  { pages: ['victimList'], copy: 'The victim portal prepares local complaints and leaves official filing to the person reporting.' },
] as const;

