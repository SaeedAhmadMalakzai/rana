"""Download the three public files the reference seed reads and git does not hold.

  data/01_admin_boundaries/cod-ab-afg/afg_admin_boundaries.geojson.zip
      OCHA COD-AB boundaries, from HDX (CC BY-IGO), about 33 MB
  data/03_settlements/hotosm_afg_populated_places/hotosm_afg_populated_places_osm_gpkg.zip
      OpenStreetMap populated places, HOT export listed on HDX (ODbL), about 11 MB
  data/06_hazards/historical_events/gdacs/gdacs_afg_events_2000_to_now.geojson
      GDACS alerts since 2000

Everything else `seed:reference` loads is in data/processed and data/09_standards_and_items.
Re-runnable: a file that is already there is kept. Pass --refresh to fetch all three again.
The OpenStreetMap export changes every day, so place counts differ a little from one download to the next.
"""
from __future__ import annotations

import json, os, sys, time, urllib.request, zipfile

from download_other_sources import gdacs

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UA = {"User-Agent": "relief-ledger-data-collector/0.1"}
HDX_PACKAGE = "https://data.humdata.org/api/3/action/package_show?id="
MAX_MB = 120  # stop if a publisher's file is suddenly far larger than expected
ATTEMPTS = 3
GDACS_FILE = "data/06_hazards/historical_events/gdacs/gdacs_afg_events_2000_to_now.geojson"

# (HDX dataset, file name its link ends with, folder under data/)
HDX_FILES = [
    ("cod-ab-afg", "afg_admin_boundaries.geojson.zip", "01_admin_boundaries/cod-ab-afg"),
    ("hotosm_afg_populated_places", "hotosm_afg_populated_places_osm_gpkg.zip", "03_settlements/hotosm_afg_populated_places"),
]


def open_url(url: str, more_headers: dict | None = None):
    return urllib.request.urlopen(urllib.request.Request(url, headers={**UA, **(more_headers or {})}), timeout=300)


def resource_url(dataset: str, file_name: str) -> str:
    """The download link of one file of an HDX dataset, read from HDX's own list of that dataset's files."""
    def listing() -> list:
        with open_url(HDX_PACKAGE + dataset) as r:
            return json.load(r)["result"]["resources"]

    resources = with_retries(f"the file list of {dataset}", listing)
    for res in resources:
        url = res.get("download_url") or res.get("url") or ""
        if url.startswith("https://") and url.split("?")[0].endswith("/" + file_name):
            return url
    raise SystemExit(f"{dataset}: HDX lists no file named {file_name}. Open https://data.humdata.org/dataset/{dataset} and check.")


def with_retries(what: str, action):
    """Publishers' servers sometimes drop a connection: try three times, and say so each time."""
    for attempt in range(1, ATTEMPTS + 1):
        try:
            return action()
        except OSError as e:  # URLError, timeouts and dropped connections are all OSError
            if attempt == ATTEMPTS:
                raise SystemExit(f"{what}: failed {ATTEMPTS} times, last error: {e}")
            print(f"  retry {attempt} of {ATTEMPTS - 1} for {what}: {e}", file=sys.stderr)
            time.sleep(5 * attempt)


def download(url: str, dest: str) -> int:
    """Fetch one file. A connection that closes early is noticed, and the next try continues where it stopped."""
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    tmp = dest + ".part"
    version = None  # the publisher's tag of the copy being fetched: a retry continues only that same copy

    def fetch() -> int:
        nonlocal version
        have = os.path.getsize(tmp) if version and os.path.exists(tmp) else 0
        resume = {"Range": f"bytes={have}-", "If-Range": version} if have else None
        with open_url(url, resume) as r:
            if r.status != 206:  # the server sends the whole file (again)
                have = 0
            version = r.headers.get("ETag")
            announced = int(r.headers.get("Content-Length") or 0)
            if have + announced > MAX_MB * 1e6:
                raise SystemExit(f"{url}: larger than {MAX_MB} MB, not downloaded")
            size = have
            with open(tmp, "ab" if have else "wb") as f:
                while chunk := r.read(1 << 20):
                    size += len(chunk)
                    if size > MAX_MB * 1e6:
                        raise SystemExit(f"{url}: larger than {MAX_MB} MB, stopped")
                    f.write(chunk)
        if announced and size != have + announced:
            raise OSError(f"the connection closed early, at {size / 1e6:.1f} of {(have + announced) / 1e6:.1f} MB")
        return size

    size = with_retries(os.path.basename(dest), fetch)
    if dest.endswith(".zip") and not zipfile.is_zipfile(tmp):
        os.remove(tmp)
        raise SystemExit(f"{os.path.basename(dest)}: what arrived is not a complete zip file. Run the script again.")
    os.replace(tmp, dest)
    return size


def main() -> None:
    refresh = "--refresh" in sys.argv[1:]
    for dataset, file_name, folder in HDX_FILES:
        dest = os.path.join(ROOT, "data", folder, file_name)
        if os.path.exists(dest) and os.path.getsize(dest) > 0 and not refresh:
            print("kept      ", os.path.relpath(dest, ROOT))
            continue
        size = download(resource_url(dataset, file_name), dest)
        print("downloaded", os.path.relpath(dest, ROOT), f"({size / 1e6:.1f} MB)")
    if os.path.exists(os.path.join(ROOT, GDACS_FILE)) and not refresh:
        print("kept      ", GDACS_FILE)
    else:
        gdacs()


if __name__ == "__main__":
    main()
