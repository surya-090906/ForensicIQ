import type { IdentifierKind } from '../api';

export const kindLabels: Record<IdentifierKind, string> = {
  email: 'Email',
  phone: 'Phone',
  ipv4: 'IPv4',
  url: 'URL',
  timestamp: 'Timestamp',
  upi_id: 'UPI ID',
  transaction_id: 'Transaction ID (UTR)',
  ifsc: 'IFSC',
  account_number: 'Account number (masked)',
  amount: 'Amount (INR)',
};
