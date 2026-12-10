import json, random, sys, time, urllib.request, urllib.parse, statistics

tok = sys.argv[1]
base = "http://127.0.0.1:3000/api/v1"
random.seed(7)

def call(method, path, data=None, ctype="application/json"):
    req = urllib.request.Request(base + path, data=data, method=method,
                                 headers={"Authorization": "Bearer " + tok, "Content-Type": ctype})
    with urllib.request.urlopen(req) as r:
        body = r.read()
        return json.loads(body) if body else None

# ---- ground truth: 24 files across csv/txt/json, entities planted with known truth ----
N_ENT = 12
emails = [f"user{i}@example.test" for i in range(N_ENT)]
phones = [f"+91900000{1000 + i}" for i in range(N_ENT)]
ips = [f"203.0.113.{10 + i}" for i in range(N_ENT)]
urls = [f"https://pay{i}.example.test/u/{i}" for i in range(N_ENT)]
utrs = [f"{4096000000 + i * 7919}" for i in range(N_ENT)]
truth_files = []  # (filename, kind, content, {(kind, normalized)}, events[(utc, text)])
def norm_phone(p): return p
for f in range(24):
    ids = random.sample(range(N_ENT), 3)
    ts = [f"2026-03-{1 + (f * 3 + k) % 28:02d}T{(8 + k * 3) % 24:02d}:15:00+05:30" for k in range(3)]
    ents = set()
    lines = []
    for k, i in enumerate(ids):
        e, p, ip, u, t = emails[i], phones[i], ips[i], urls[i], utrs[i]
        ents |= {("email", e), ("phone", p), ("ipv4", ip), ("url", u), ("transaction_id", t)}
        lines.append((ts[k], f"{ts[k]} contact {e} call {p} from {ip} see {u} UTR: {t}"))
    kind = ["csv", "txt", "json"][f % 3]
    if kind == "csv":
        content = "time,note\n" + "\n".join(f'{t},"{n}"' for t, n in lines) + "\n"
        name = f"evidence-{f:02d}.csv"; mt = "text/csv"
    elif kind == "txt":
        content = "\n".join(n for _, n in lines) + "\n"; name = f"evidence-{f:02d}.txt"; mt = "text/plain"
    else:
        content = json.dumps([{"time": t, "note": n} for t, n in lines]); name = f"evidence-{f:02d}.json"; mt = "application/json"
    truth_files.append((name, mt, content, ents, [t for t, _ in lines]))

case = call("POST", "/cases", json.dumps({"title": "Benchmark case", "purpose": "Synthetic labelled benchmark"}).encode())
cid = case["id"]
times = []
for name, mt, content, _, _ in truth_files:
    t0 = time.perf_counter()
    call("POST", f"/cases/{cid}/evidence?filename={name}", content.encode(), mt)
    times.append(time.perf_counter() - t0)

# ---- entity extraction P/R/F1 (per file, on the planted kinds) ----
ids_all = call("GET", f"/cases/{cid}/identifiers")["items"]
ev = {e["id"]: e["filename"] for e in call("GET", f"/cases/{cid}/evidence")}
got = {}
for i in ids_all:
    if i["kind"] in ("email", "phone", "ipv4", "url", "transaction_id"):
        got.setdefault(ev[i["evidence_id"]], set()).add((i["kind"], i["normalized"]))
tp = fp = fn = 0
per_kind = {}
for name, _, _, ents, _ in truth_files:
    g = got.get(name, set())
    tp += len(g & ents); fp += len(g - ents); fn += len(ents - g)
    for k in ("email", "phone", "ipv4", "url", "transaction_id"):
        a = {x for x in g if x[0] == k}; b = {x for x in ents if x[0] == k}
        d = per_kind.setdefault(k, [0, 0, 0]); d[0] += len(a & b); d[1] += len(a - b); d[2] += len(b - a)
P = tp / (tp + fp) if tp + fp else 0; R = tp / (tp + fn) if tp + fn else 0
F = 2 * P * R / (P + R) if P + R else 0

# ---- evidence correlation: entities truly shared across >=2 files vs shared-identifier findings ----
occ = {}
for name, _, _, ents, _ in truth_files:
    for e in ents: occ.setdefault(e, set()).add(name)
true_shared = {e[1] for e, s in occ.items() if len(s) >= 2}
fnd = call("GET", f"/cases/{cid}/findings")["findings"]
found_shared = set()
for f in fnd:
    if f["rule_id"] == "shared-identifier":
        found_shared.add(f["observed"][0])
rel_tp = len(found_shared & true_shared); rel_fp = len(found_shared - true_shared); rel_fn = len(true_shared - found_shared)
rP = rel_tp / (rel_tp + rel_fp) if rel_tp + rel_fp else 0; rR = rel_tp / (rel_tp + rel_fn) if rel_tp + rel_fn else 0

# ---- timeline ordering accuracy: known-offset events must be in true UTC order ----
tl = call("GET", f"/cases/{cid}/timeline")["events"]
known = [e["utc"] for e in tl if e["utc"]]
ordered_pairs = sum(1 for a, b in zip(known, known[1:]) if a <= b)
tl_acc = ordered_pairs / max(len(known) - 1, 1)
expected_events = sum(len(t[4]) for t in truth_files)

# ---- evidence retrieval: search each planted email; relevant = files containing it ----
hit = tot_rel = 0
for e in emails:
    relevant = {n for n, _, _, ents, _ in truth_files if ("email", e) in ents}
    res = call("GET", f"/cases/{cid}/search?q=" + urllib.parse.quote(e))
    items = res.get("hits", [])
    retrieved = {ev.get(x.get("evidence_id")) for x in items}
    hit += len(relevant & retrieved); tot_rel += len(relevant)

# ---- traceability: findings and matches that carry evidence/locator references ----
matches = call("GET", f"/cases/{cid}/matches")["items"]
tr_f = sum(1 for f in fnd if f.get("evidence_ids"))
tr_m = sum(1 for m in matches if m.get("observations"))
trace = (tr_f + tr_m) / max(len(fnd) + len(matches), 1)

print(json.dumps({
    "files": len(truth_files),
    "avg_seconds_per_file": round(statistics.mean(times), 4), "p95_seconds": round(sorted(times)[int(len(times) * .95) - 1], 4),
    "extraction": {"precision": round(P, 4), "recall": round(R, 4), "f1": round(F, 4), "tp": tp, "fp": fp, "fn": fn,
                   "per_kind": {k: {"tp": v[0], "fp": v[1], "fn": v[2]} for k, v in per_kind.items()}},
    "relationships_shared_entities": {"precision": round(rP, 4), "recall": round(rR, 4), "true_shared": len(true_shared), "found": len(found_shared)},
    "timeline": {"events_expected": expected_events, "events_returned": len(tl), "known_events": len(known), "ordering_accuracy": round(tl_acc, 4)},
    "retrieval_recall": round(hit / max(tot_rel, 1), 4),
    "traceability_pct": round(100 * trace, 2), "findings": len(fnd), "matches": len(matches),
}, indent=1))
