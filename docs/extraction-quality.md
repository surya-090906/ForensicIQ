# Synthetic extraction quality

The golden test in `crates/api/src/evidence/extract.rs` checks 64 labelled lines
per kind, including 48 positive lines and 16 hard negatives. The fixtures vary
case, whitespace, punctuation, labels, and Unicode lookalikes. The timestamp
row uses the timeline scanner and compares raw timestamp text. All other rows
compare normalized values for the labelled kind.

| Kinds | Positive lines per kind | Negative lines per kind | Minimum precision | Minimum recall |
| --- | ---: | ---: | ---: | ---: |
| Email, phone, IPv4, URL, timestamp, UPI ID, transaction ID, IFSC, account number, amount | 48 | 16 | 0.99 | 0.90 |

Precision counts unmatched predictions as false positives. Recall counts
positive lines whose expected value is missing. The test prints observed
precision and recall for each kind. The table gives the fixture sizes and
passing thresholds. Observed scores are pending CI execution. The fixtures are
synthetic and the scores do not estimate real-world accuracy.
