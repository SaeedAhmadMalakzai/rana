"""Download HDX files listed in data/00_catalog/download_manifest.csv.
Re-runnable: files already downloaded with the same size are skipped.
Writes data/00_catalog/downloaded_files.csv (path, size, sha256, source URL, date)."""
import csv, fnmatch, hashlib, json, os, re, sys, time, urllib.request

MAX_MB = 260          # never pull a single file larger than this
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UA = {"User-Agent": "relief-ledger-data-collector/0.1"}

def safe(name):
    return re.sub(r"[^A-Za-z0-9._()-]+", "_", name).strip("_")[:150]

def fetch(url, dest):
    tmp = dest + ".part"
    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=300) as r, open(tmp, "wb") as f:
                size = int(r.headers.get("Content-Length") or 0)
                if size > MAX_MB * 1e6:
                    return "skipped_too_large"
                while chunk := r.read(1 << 20):
                    f.write(chunk)
            os.replace(tmp, dest)
            return "ok"
        except Exception as e:  # report and retry, never swallow silently
            print(f"  retry {attempt + 1} {url}: {e}", file=sys.stderr)
            time.sleep(3 * (attempt + 1))
    if os.path.exists(tmp):
        os.remove(tmp)
    return "failed"

def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while b := f.read(1 << 20):
            h.update(b)
    return h.hexdigest()

def main():
    pkgs = json.load(open(os.path.join(ROOT, "raw_api/hdx_afg_packages.json")))
    manifest = list(csv.DictReader(open(os.path.join(ROOT, "data/00_catalog/download_manifest.csv"))))
    log = []
    for m in manifest:
        matched = [p for p in pkgs if fnmatch.fnmatch(p["name"], m["dataset_pattern"])]
        if not matched:
            log.append({"status": "dataset_not_found", "dataset": m["dataset_pattern"], "file": "", "path": "", "size_bytes": 0, "sha256": "", "url": "", "downloaded_at": "", "priority": m["priority"]})
            continue
        for p in matched:
            for r in p.get("resources", []):
                fname = r.get("name") or ""
                url = r.get("download_url") or r.get("url") or ""
                if not re.search(m["file_regex"], fname, re.I) or not url.startswith("http"):
                    continue
                folder = os.path.join(ROOT, "data", m["target_folder"], safe(p["name"]))
                os.makedirs(folder, exist_ok=True)
                base = safe(os.path.basename(url.split("?")[0])) or safe(fname)
                dest = os.path.join(folder, base)
                if os.path.exists(dest) and os.path.getsize(dest) > 0:
                    status = "already_had"
                else:
                    print(f"[{m['priority']}] {p['name']} :: {fname}")
                    status = fetch(url, dest)
                ok = os.path.exists(dest)
                log.append({"status": status, "dataset": p["name"], "file": fname,
                            "path": os.path.relpath(dest, ROOT) if ok else "",
                            "size_bytes": os.path.getsize(dest) if ok else 0,
                            "sha256": sha256(dest) if ok else "", "url": url,
                            "downloaded_at": time.strftime("%Y-%m-%d"), "priority": m["priority"]})
    out = os.path.join(ROOT, "data/00_catalog/downloaded_files.csv")
    with open(out, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(log[0])); w.writeheader(); w.writerows(log)
    from collections import Counter
    print(Counter(x["status"] for x in log), "MB:", round(sum(x["size_bytes"] for x in log) / 1e6))

if __name__ == "__main__":
    main()
