use std::{
    env,
    error::Error,
    fs::File,
    io::{BufWriter, Write},
};

use serde_json::json;

mod entity_tasks;
mod generate;
mod sha256;

fn main() -> Result<(), Box<dyn Error>> {
    let mut arguments = env::args_os().skip(1);
    let first = arguments.next();
    if first.as_deref() == Some(std::ffi::OsStr::new("generate")) {
        return generate::run(arguments);
    }
    let output = first
        .filter(|_| arguments.next().is_none())
        .ok_or("usage: forensiciq-training-data <output.jsonl>")?;
    let mut writer = BufWriter::new(File::create_new(output)?);

    for (split, count) in [("train", 180), ("validation", 30), ("test", 30)] {
        for index in 0..count {
            let case_id = format!("FX-{split}-{index:03}");
            let answerable = index % 2 == 0;
            let amount = 500 + 25 * index;
            let other_id = format!("OTHER-{index:03}");
            let (question, target, distractor) = match split {
                "train" => (
                    format!("Which source confirms the refund for {case_id}?"),
                    format!("Refund confirmation: {case_id} was refunded INR {amount}."),
                    format!("Refund request for {case_id}: awaiting confirmation."),
                ),
                "validation" => (
                    format!("Which source confirms a hold release for {case_id}?"),
                    format!("Custodian notice: the hold for {case_id} was released."),
                    format!("Hold release requested for {case_id}; still under review."),
                ),
                _ => (
                    format!("Which source confirms settlement for {case_id}?"),
                    format!("Settlement notice: {case_id} settled for INR {amount}."),
                    format!("Settlement for {case_id} is scheduled, pending confirmation."),
                ),
            };
            let unrelated = target.replace(&case_id, &other_id);
            let mut sources = [
                if answerable {
                    target
                } else {
                    format!("Acknowledgement recorded for {case_id}; outcome not stated.")
                },
                distractor,
                unrelated,
            ];
            let shift = (index / 2) % sources.len();
            sources.rotate_right(shift);
            let mut prompt = format!(
                "{question}\nReturn only the source ID (S1, S2, or S3), or ABSTAIN if no source confirms it.\n"
            );
            for (position, source) in sources.iter().enumerate() {
                prompt.push_str(&format!("S{}: {source}\n", position + 1));
            }
            let expected = if answerable {
                format!("S{}", shift + 1)
            } else {
                String::from("ABSTAIN")
            };
            let record = json!({
                "case_id": case_id,
                "split": split,
                "messages": [
                    {"role": "user", "content": prompt},
                    {"role": "assistant", "content": expected}
                ]
            });
            serde_json::to_writer(&mut writer, &record)?;
            writeln!(writer)?;
        }
    }
    writer.flush()?;
    Ok(())
}
