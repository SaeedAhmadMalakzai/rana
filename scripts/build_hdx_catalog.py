"""Build a catalogue of every HDX dataset tagged Afghanistan, mapped to ReliefLedger data categories.
Input: raw_api/hdx_afg_packages.json (HDX CKAN package_search, fq=groups:afg)
Output: data/00_catalog/hdx_datasets.csv, data/00_catalog/hdx_resources.csv"""
import csv, json, sys

RULES = [  # (category, tags or title words) first match wins
    ("01_admin_boundaries", ["administrative boundaries-divisions", "cod-ab", "administrative divisions"]),
    ("02_population", ["baseline population", "population", "demographics", "cod-ps", "census"]),
    ("03_settlements", ["populated places-settlements", "settlements"]),
    ("04_buildings", ["buildings", "building footprints"]),
    ("05_infrastructure", ["facilities-infrastructure", "health facilities", "education facilities-schools", "roads", "transportation", "airports", "waterways", "markets"]),
    ("06_hazards", ["earthquake-tsunami", "natural disasters", "flooding", "hazards and risk", "climate hazards", "climate-weather", "damage assessment", "drought", "landslides-mudslides", "avalanche", "environment", "fires"]),
    ("07_humanitarian_response", ["who is doing what and where-3w-4w-5w", "operational presence", "operational capacity", "funding", "humanitarian response plan-hrp", "cash voucher assistance-cva", "non-food items-nfi", "shelter"]),
    ("08_needs_and_vulnerability", ["needs assessment", "people in need-pin", "humanitarian needs overview-hno", "affected population", "food security", "integrated food security phase classification-ipc", "nutrition", "displacement", "internally displaced persons-idp", "returnees", "refugees", "poverty", "disability", "protection", "health", "education", "water sanitation and hygiene-wash", "livelihoods", "agriculture-livestock", "gender and age disaggregated data-gadd", "humanitarian access"]),
]

def category(p):
    tags = {t["name"] for t in p.get("tags", [])}
    title = (p.get("title") or "").lower()
    for cat, keys in RULES:
        if tags & set(keys) or any(k in title for k in keys if " " not in k and len(k) > 5):
            return cat
    return "99_other"

def main():
    pkgs = json.load(open("raw_api/hdx_afg_packages.json"))
    ds_rows, res_rows = [], []
    for p in pkgs:
        org = (p.get("organization") or {}).get("title", "")
        cat = category(p)
        url = f"https://data.humdata.org/dataset/{p['name']}"
        ds_rows.append({
            "category": cat, "title": p.get("title"), "publisher": org,
            "last_modified": (p.get("last_modified") or p.get("metadata_modified") or "")[:10],
            "dataset_date": p.get("dataset_date", ""), "update_frequency": p.get("data_update_frequency", ""),
            "licence": p.get("license_title", ""), "tags": ";".join(sorted(t["name"] for t in p.get("tags", []))),
            "n_files": len(p.get("resources", [])), "url": url, "hdx_id": p["name"],
        })
        for r in p.get("resources", []):
            res_rows.append({
                "category": cat, "dataset": p["name"], "file_name": r.get("name"), "format": (r.get("format") or "").lower(),
                "size_mb": round((r.get("size") or 0) / 1e6, 2), "last_modified": (r.get("last_modified") or "")[:10],
                "download_url": r.get("download_url") or r.get("url"),
            })
    ds_rows.sort(key=lambda r: (r["category"], r["publisher"], r["title"]))
    for name, rows in [("hdx_datasets.csv", ds_rows), ("hdx_resources.csv", res_rows)]:
        with open(f"data/00_catalog/{name}", "w", newline="") as f:
            w = csv.DictWriter(f, fieldnames=list(rows[0])); w.writeheader(); w.writerows(rows)
    import collections
    print(collections.Counter(r["category"] for r in ds_rows))
    print("files:", len(res_rows), "total MB:", round(sum(r["size_mb"] for r in res_rows)))

if __name__ == "__main__":
    sys.exit(main())
