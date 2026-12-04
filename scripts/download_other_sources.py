"""Download non-HDX open sources: USGS earthquake catalogue and GDACS disaster events for Afghanistan.
Re-runnable; overwrites with fresh copies."""
import json, os, time, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UA = {"User-Agent": "relief-ledger-data-collector/0.1"}
BBOX = "minlatitude=29.3&maxlatitude=38.5&minlongitude=60.4&maxlongitude=74.9"

def get_json(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=300) as r:
        return json.load(r)

def save(obj, rel):
    path = os.path.join(ROOT, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    json.dump(obj, open(path, "w"))
    print(rel, len(obj.get("features", [])), "features")

def usgs():
    base = "https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&orderby=time-asc&" + BBOX
    save(get_json(base + "&starttime=1900-01-01&minmagnitude=4.5"), "data/06_hazards/earthquakes/usgs/usgs_afg_m4.5plus_1900_to_now.geojson")
    save(get_json(base + "&starttime=2000-01-01&minmagnitude=3&maxmagnitude=4.5"), "data/06_hazards/earthquakes/usgs/usgs_afg_m3_to_m4.5_2000_to_now.geojson")

def gdacs():
    feats, page = [], 1
    while True:
        url = ("https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=EQ;FL;DR;TC;VO;WF"
               f"&country=Afghanistan&fromDate=2000-01-01&toDate={time.strftime('%Y-%m-%d')}&pageNumber={page}")
        try:
            d = get_json(url)
        except Exception as e:
            print("gdacs stop at page", page, e); break
        f = d.get("features", [])
        if not f: break
        feats += f; page += 1
        if page > 50: break
    save({"type": "FeatureCollection", "features": feats}, "data/06_hazards/historical_events/gdacs/gdacs_afg_events_2000_to_now.geojson")

def fts(years=range(2021, int(time.strftime("%Y")) + 1)):
    """OCHA FTS funding flows (donor -> recipient organisation) for Afghanistan, all pages."""
    for y in years:
        url, flows = f"https://api.hpc.tools/v1/public/fts/flow?countryISO3=AFG&year={y}&limit=1000", []
        while url:
            d = get_json(url)
            flows += d.get("data", {}).get("flows", [])
            url = d.get("meta", {}).get("nextLink")
        rel = f"data/07_humanitarian_response/funding/fts_flows/fts_flows_afg_{y}.json"
        json.dump(flows, open(os.path.join(ROOT, rel), "w"))
        print(rel, len(flows), "flows")

if __name__ == "__main__":
    import sys
    jobs = {"usgs": usgs, "gdacs": gdacs, "fts": fts}
    for name in (sys.argv[1:] or jobs):
        jobs[name]()
