use serde_json::{Value, json};

use crate::generate::SplitMix64;

pub(super) const VERSION: &str = "forensiciq-synthetic-v2";

pub(super) fn records(family: &str, rng: &mut SplitMix64) -> Vec<Value> {
    let suffix = family.to_ascii_lowercase();
    let email = format!("Veyra.{suffix}@Example.Test");
    let phone = format!("90000{:05}", rng.next() % 100_000);
    let international = format!("+91 {} {}", &phone[..5], &phone[5..]);
    let host = format!("desk-{suffix}.example.test");
    let url = format!("HTTPS://{host}/Receipt");
    let handle = format!("veyra-{suffix}");
    let upi = format!("{handle}@mockpsp");
    let number = rng.next() % 100_000;
    let txn = format!("0007{number:05}");
    let account = format!("0000000{number:05}");
    let octet = rng.next() % 253 + 1;
    let subnets = ["203.0.113", "198.51.100", "192.0.2"];
    let subnet = number as usize % subnets.len();
    let ip = format!("{}.{octet}", subnets[subnet]);
    let other_ip = format!("{}.{}", subnets[subnet], octet + 1);
    let unrelated_ip = format!("{}.{octet}", subnets[(subnet + 1) % subnets.len()]);
    let rupees = rng.next() % 900 + 100;
    let amount = format!("₹1,{rupees}.50");
    let plain_amount = format!("INR 1{rupees}.50");
    let label = ["UTR", "RRN", "tXn", "Ref", "Order ID"][number as usize % 5];
    let account_label = ["A/c", "aCCOUNT"][number as usize % 2];
    let normalized_email = email.to_ascii_lowercase();
    let normalized_url = format!("https://{host}/Receipt");
    let normalized_phone = format!("+91{phone}");

    let mut rows = vec![
        extraction(
            family,
            "chat",
            format!("{family} [Veyra ? chat]  cALL [{international}],  via [{upi}]."),
            &[
                ("phone", &international, json!(normalized_phone)),
                ("upi_id", &upi, json!(upi)),
            ],
        ),
        extraction(
            family,
            "header",
            format!("{family}\tFrom: <{email}>; Received: [{ip}]. Link: ({url}),"),
            &[
                ("email", &email, json!(normalized_email)),
                ("ipv4", &ip, json!(ip)),
                ("url", &url, json!(normalized_url)),
            ],
        ),
        extraction(
            family,
            "statement",
            format!(
                "{family} | {label} : [{txn}] | {account_label} : {account}; iFsC [zzzz0fx0001]"
            ),
            &[
                ("transaction_id", &txn, json!(txn)),
                ("account_number", &account, json!(account)),
                ("ifsc", "zzzz0fx0001", json!("ZZZZ0FX0001")),
            ],
        ),
        extraction(
            family,
            "receipt",
            format!("Veyra receipt {family}:  tOtAL [{amount}].  OCR    02/03/2026"),
            &[("amount", &amount, json!((1000 + rupees) * 100 + 50))],
        ),
    ];
    for (index, invalid) in [
        "1.2.3.4.5",
        "999.1.1.1",
        &account,
        "a@localhost",
        "v1.2.3.4",
        "202603021045",
        "02/03/2026",
    ]
    .into_iter()
    .enumerate()
    {
        rows.push(extraction(
            family,
            &format!("negative-{index}"),
            format!("{family} OCR note: [{invalid}]."),
            &[],
        ));
    }

    let email_typo = format!("veyro.{suffix}@example.test");
    let other_upi = format!("{handle}@alttpsp");
    let other_url = format!("https://{host}/Ledger");
    let short_txn = format!("7{number:05}");
    for (tier, reason, left, right, left_text, right_text) in [
        (
            "normalized",
            "phone_same_last10",
            international.as_str(),
            phone.as_str(),
            format!("Call [{international}]."),
            format!("Callback: {phone}."),
        ),
        (
            "near",
            "email_edit_distance_1",
            &normalized_email,
            &email_typo,
            format!("From: <{normalized_email}>"),
            format!("Reply-To: <{email_typo}>"),
        ),
        (
            "near",
            "upi_same_handle_other_psp",
            &upi,
            &other_upi,
            format!("Payee [{upi}]."),
            format!("UPI [{other_upi}]."),
        ),
        (
            "near",
            "ip_same_slash24",
            &ip,
            &other_ip,
            format!("Relay [{ip}]."),
            format!("Peer [{other_ip}]."),
        ),
        (
            "normalized",
            "url_same_host",
            &url,
            &other_url,
            format!("Receipt ({url})."),
            format!("Ledger ({other_url})."),
        ),
        (
            "normalized",
            "transaction_id_same_ignoring_leading_zeros",
            &txn,
            &short_txn,
            format!("{label}: [{txn}]."),
            format!("Ref: [{short_txn}]."),
        ),
        (
            "exact",
            "amount_equal_across_evidence",
            &amount,
            &plain_amount,
            format!("Total {amount}."),
            format!("Total {plain_amount}."),
        ),
        (
            "none",
            "none",
            &ip,
            &unrelated_ip,
            format!("Visitor [{ip}]."),
            format!("Route [{unrelated_ip}]."),
        ),
    ] {
        let input = json!([
            {"id": "E1", "text": format!("{family} {left_text}")},
            {"id": "E2", "text": format!("{family} {right_text}")},
        ]);
        let values = if tier == "none" {
            json!([])
        } else {
            json!([{"evidence_id": "E1", "raw": left}, {"evidence_id": "E2", "raw": right}])
        };
        rows.push(record(
            family,
            "suggest_matches",
            reason,
            input,
            json!([
                {"tier": tier, "reason": reason, "values": values}
            ]),
        ));
    }
    rows
}

fn extraction(
    family: &str,
    variant: &str,
    input: String,
    entities: &[(&str, &str, Value)],
) -> Value {
    let output: Vec<_> = entities
        .iter()
        .map(|(kind, raw, normalized)| {
            let byte = input.find(raw).expect("fixture contains its annotation");
            let start = input[..byte].chars().count();
            json!({"kind": kind, "raw": raw, "normalized": normalized, "start": start,
               "end": start + raw.chars().count()})
        })
        .collect();
    record(
        family,
        "extract_entities",
        variant,
        json!(input),
        json!(output),
    )
}

fn record(family: &str, task: &str, variant: &str, input: Value, output: Value) -> Value {
    json!({
        "id": format!("{family}-{task}-{variant}"),
        "case_family": family,
        "task": task,
        "input": input,
        "output": output
    })
}

#[cfg(test)]
mod tests;
