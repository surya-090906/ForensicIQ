function textPdf(lines: readonly string[]) {
  // All fixture text and PDF syntax are ASCII, so string offsets are byte offsets.
  const text = lines.map((line) => '(' + line.replace(/[\\()]/g, '\\$&') + ') Tj T*').join('\n');
  const stream = 'BT /F1 12 Tf 15 TL 24 270 Td\n' + text + '\nET\n';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream',
  ];
  let pdf = '%PDF-1.4\n';
  const entries = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += (index + 1) + ' 0 obj\n' + object + '\nendobj\n';
    return String(offset).padStart(10, '0') + ' 00000 n \n';
  });
  const xref = pdf.length;
  pdf += 'xref\n0 6\n0000000000 65535 f \n' + entries.join('')
    + 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  return new TextEncoder().encode(pdf);
}

export const demoPurpose = 'ForensicIQ rich demo seed v1 (fictional data)';

export const scenarios = [
  { title: 'Synthetic duplicate receipt (rich demo)', code: 'UPI-DEMO', name: 'Nila Venn',
    account: 'merchant-77', detail: 'A seller supplied two copies of the same payment receipt.',
    records: ['Seller: The second message attaches a copy of the first receipt.',
      'Buyer: I can see one debit in the bank statement.'] },
  { title: 'Synthetic investment-scam chat trail', code: 'INV-DEMO', name: 'Ira Pell',
    account: 'orchid-ledger', detail: 'A chat contact claimed that a deposit would unlock a fictional investment account.',
    records: ['Contact: A new deposit is required before a withdrawal can be reviewed.',
      'Customer: My withdrawal has no settlement reference.'] },
  { title: 'Synthetic SIM-swap bank takeover', code: 'SIM-DEMO', name: 'Ravi Lorne',
    account: 'lantern-mobile', detail: 'A customer reported losing mobile service before an unfamiliar debit.',
    records: ['Customer: My handset showed no service before the debit alert arrived.',
      'Support: The account event export records a SIM replacement request with an unverified owner.'] },
] as const;

export type Scenario = typeof scenarios[number];

export function makeScenario(scenario: Scenario) {
  const index = scenarios.indexOf(scenario) + 1;
  const reference = `${scenario.code}-0001`;
  const email = `contact@${scenario.account}.example.test`;
  const ip = index === 2 ? '198.51.100.12' : `203.0.113.${9 + index}`;
  const phone = `+91 9000000${100 + index}`;
  const local = '2026-03-01 10:15:00';
  const upi = `demo-${scenario.account}@oksynthetic`;
  const utr = `DeMo1234500${index}`;
  const ifsc = `DEMO000000${index}`;
  const transfer = [`UPI ID: ${upi}`, `UTR: ${utr}`, ifsc, 'INR 75000.00', phone];
  const confirmation = [`UPI ID: ${upi}`, `UTR:  ${utr.toUpperCase()}`, ifsc.toLowerCase(),
    'Rs. 75,000', phone.slice(4)];
  const receipt = [
    'timestamp,payer,payee,amount_inr,reference,note',
    `${local},${email},${scenario.account},75000,${reference},Synthetic payment receipt`,
    `${local},${phone},${scenario.account},75000,${reference},Synthetic callback number`,
  ].join('\n');
  const ledger = [
    { ref: reference, amount: 7500000, direction: 'debit' },
    { ref: `${reference}-R`, amount: 1500000, direction: 'credit' },
    { ref: `${scenario.code}-HELD-02`, amount: 3500000, direction: 'debit' },
    { ref: `${scenario.code}-OPEN-03`, amount: 800000, direction: 'debit' },
    { ref: `${scenario.code}-OPEN-04`, amount: 125000, direction: 'debit' },
  ] as const;
  const statement = [
    'timestamp,account,counterparty,amount_inr,direction,reference,source_ip',
    ...ledger.map(({ ref, amount, direction }, row) =>
      `2026-03-0${row + 1}T10:15:04+05:30,ACCT-${scenario.code},${scenario.account},${amount / 100},${direction},${ref},${ip}`),
  ].join('\n');
  return {
    reference, ledger, local,
    files: [
      { filename: 'receipt.csv', mediaType: 'text/csv', content: receipt },
      { filename: 'receipt-copy.csv', mediaType: 'text/csv', content: receipt },
      { filename: 'bank-statement.csv', mediaType: 'text/csv', content: statement },
      { filename: 'chat-notes.txt', mediaType: 'text/plain',
        content: [`Fictional intake from ${scenario.name}: ${scenario.detail}`,
          `Login from ${ip} at ${local} for ${reference}.`, `Contact ${email} or ${phone}.`, ...scenario.records].join('\n') },
      { filename: 'account-events.json', mediaType: 'application/json',
        content: JSON.stringify({ fictional: true, name: scenario.name, reference, email, ip, phone,
          url: `https://${scenario.account}.example.test/activity`, timestamp: '2026-03-01T10:15:04+05:30' }) },
      { filename: 'transfer.log', mediaType: 'text/plain', content: [reference, ...transfer].join('\n') },
      { filename: 'transfer-confirmation.md', mediaType: 'text/markdown', content: [reference, ...confirmation].join('\n') },
      ...(index === 1 ? [{ filename: 'transfer-advice.pdf', mediaType: 'application/pdf',
        content: textPdf([reference, ...transfer]) }] : []),
    ],
  };
}

export const caseSteps = [
  ['create', 'Create the case or skip an existing title'],
  ['evidence', 'Upload evidence and read its observations'],
  ['claims', 'Cite sources, correct the receipt and review claims'],
  ['ledger', 'Build the canonical transaction ledger'],
  ['recovery', 'Record the refund and active hold'],
  ['tasks', 'Create and update case tasks'],
  ['requests', 'Approve and mock-send institution requests'],
  ['complaint', 'Prepare the synthetic victim complaint'],
  ['verify', 'Draft the certificate, preview exclusions and verify integrity'],
] as const;

export const demoSteps = [
  { id: 'access', label: 'Check investigator, reviewer and victim access' },
  ...scenarios.flatMap(({ code, title }) => caseSteps.map(([step, label]) => ({
    id: `${code}/${step}`, label: `${title} · ${label}`,
  }))),
];
