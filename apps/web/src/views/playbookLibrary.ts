type Playbook = {
  id: string;
  version: string;
  title: string;
  steps: readonly string[];
  source?: { label: string; href: string };
};

export const playbooks: readonly Playbook[] = [
  {
    id: 'online-fraud', version: '1.0', title: 'Handling a UPI/online fraud report',
    steps: [
      'Direct anyone reporting fraud to call 1930 immediately and file a report at cybercrime.gov.in. These are the official Indian reporting channels.',
      'Preserve transaction references, amounts, timestamps as shown, and relevant messages or receipts. Reporting should proceed while evidence is gathered.',
      'Record any official acknowledgement the reporting person supplies. ForensicIQ does not file or confirm official submissions.',
    ],
    source: { label: 'National Cyber Crime Reporting Portal', href: 'https://cybercrime.gov.in/' },
  },
  {
    id: 'evidence-hash', version: '1.0', title: 'Preserving original evidence and recording its hash',
    steps: [
      'Preserve the original bytes in controlled storage and document the source, collection time, collector, and custody transfers.',
      'Compute and record the SHA-256 digest of the original bytes together with the algorithm and evidence reference.',
      'Work from a verified copy and link derived material to its source. A matching digest establishes byte equality.',
    ],
  },
  {
    id: 'shared-identifiers', version: '1.0', title: 'Treating shared identifiers as leads',
    steps: [
      'Open the source for each match and check the identifier type, original value, and context.',
      'Check for duplicate records, shared access, and other explanations. Seek independent evidence before attributing ownership or identity.',
      'Record the link as a lead and document what remains unknown.',
    ],
  },
  {
    id: 'source-correction', version: '1.0', title: 'Correcting a source and revalidating claims',
    steps: [
      'Record what changed and why in a new source revision. Preserve the original evidence and earlier revision.',
      'Review each affected claim against the current supporting and contradicting sources.',
      'Record the human review decision and reason before relying on an affected claim again.',
    ],
  },
  {
    id: 'bsa-section-63', version: '1.0', title: 'Preparing a section 63 BSA certificate draft',
    steps: [
      'Gather the record references, source or device details, production method, custody history, and recorded hashes.',
      'Have authorized legal and technical experts check the draft against section 63 and the Schedule. Flag facts that still need verification.',
      'Keep the material marked as a draft for authorized review. ForensicIQ does not certify admissibility.',
    ],
    source: { label: 'Bharatiya Sakshya Adhiniyam, 2023', href: 'https://www.indiacode.nic.in/handle/123456789/20063' },
  },
];

export function searchPlaybooks(query: string): readonly Playbook[] {
  const terms = query.toLowerCase().trim().split(/\s+/);
  return playbooks.filter(({ id, title, steps }) => {
    const content = [id, title, ...steps].join(' ').toLowerCase();
    return terms.every((term) => content.includes(term));
  });
}
