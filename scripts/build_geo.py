#!/usr/bin/env python3
"""Geometry-heavy tables for data/processed/, computed in PostGIS (no Python GIS libraries).

    python3 -I scripts/build_geo.py villages [--work DIR]   # village estimates (people, buildings, UNOSAT damage)
    python3 -I scripts/build_geo.py floods   [--work DIR]   # UNOSAT flood and mudflow areas, simplified
    python3 -I scripts/build_geo.py risk     [--work DIR]   # CLIMADA flood and earthquake points per district

The work happens in a throw-away database, `relief_ledger_staging`, inside the project's own
database container (`relief-ledger-db`, which has PostGIS 3.5, raster2pgsql and shp2pgsql).
It is created at the start and dropped at the end. The dev database is only read: district
shapes and populations, and the OpenStreetMap places the seed loaded. Raw buildings, grid
cells and damage points never reach the dev database; only per-village and per-area results
are written, as CSV files the seed loads (`pnpm --filter @relief-ledger/api seed:reference`).

Downloaded archives are untrusted: each is extracted into its own new, empty directory under
--work (a fresh temporary directory by default), read as data only, and deleted afterwards.
"""
from __future__ import annotations

import argparse
import csv
import io
import shutil
import sqlite3
import struct
import subprocess
import sys
import tempfile
import time
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
OUT = DATA / "processed"

CONTAINER = "relief-ledger-db"
DB_USER = "relief_ledger"
SOURCE_DB = "relief_ledger"
STAGING_DB = "relief_ledger_staging"
CONTAINER_TMP = "/tmp/relief-ledger-staging"

WORLDPOP_TIF = DATA / "02_population/worldpop-population-counts-2015-2030-afg/afg_pop_2026_CN_100m_R2025A_v1.tif"
BUILDINGS_ZIP = DATA / "04_buildings/hotosm_afg_buildings/hotosm_afg_buildings_osm_gpkg.zip"
DAMAGE_CSV = OUT / "unosat_damage_points.csv"
FLOOD_SHP_ZIP = DATA / "06_hazards/floods/water-extent-in-baghlan-e-jadid-district-baghlan-province-afghanistan-as-of-14-may-2024/FL20240512AFG_SHP.zip"

# UTM zone 42N: Afghanistan lies across zones 41 to 43; nearest-place areas are drawn in metres here.
UTM = 32642
# Simplified outlines are written as one GeoJSON field per layer; larger than csv's default limit.
csv.field_size_limit(16 * 1024 * 1024)


# ---------------------------------------------------------------- container helpers
def _run(cmd: list[str], data: bytes | None = None) -> bytes:
    res = subprocess.run(cmd, input=data, capture_output=True)
    if res.returncode != 0:
        sys.stderr.write(res.stderr.decode("utf-8", "replace"))
        raise SystemExit(f"failed: {' '.join(cmd[:6])} …")
    return res.stdout


def psql(sql: str, db: str = STAGING_DB) -> str:
    """Runs SQL in the container (owner role). Returns unaligned, tuples-only output."""
    out = _run(["docker", "exec", "-i", CONTAINER, "psql", "-U", DB_USER, "-d", db, "-v", "ON_ERROR_STOP=1", "-qAtX", "-F", "|"],
               sql.encode())
    return out.decode()


def copy_in(table_and_cols: str, rows: bytes) -> None:
    """COPY CSV rows (no header) into a staging table."""
    _run(["docker", "exec", "-i", CONTAINER, "psql", "-U", DB_USER, "-d", STAGING_DB, "-v", "ON_ERROR_STOP=1", "-qX",
          "-c", f"\\copy {table_and_cols} FROM STDIN WITH (FORMAT csv)"], rows)


def copy_out(query: str) -> list[dict]:
    one_line = " ".join(query.split())  # psql ends a \copy command at the first newline
    out = _run(["docker", "exec", "-i", CONTAINER, "psql", "-U", DB_USER, "-d", STAGING_DB, "-v", "ON_ERROR_STOP=1", "-qX",
                "-c", f"\\copy ({one_line}) TO STDOUT WITH (FORMAT csv, HEADER true)"])
    return list(csv.DictReader(io.StringIO(out.decode())))


def in_container(script: str) -> None:
    _run(["docker", "exec", CONTAINER, "sh", "-c", script])


def create_staging() -> None:
    psql(f"DROP DATABASE IF EXISTS {STAGING_DB}; CREATE DATABASE {STAGING_DB};", db="postgres")
    psql("CREATE EXTENSION postgis; CREATE EXTENSION postgis_raster;")
    in_container(f"rm -rf {CONTAINER_TMP} && mkdir -m 700 {CONTAINER_TMP}")


def drop_staging() -> None:
    psql(f"DROP DATABASE IF EXISTS {STAGING_DB};", db="postgres")
    in_container(f"rm -rf {CONTAINER_TMP}")


def copy_reference_from_dev() -> None:
    """District shapes and populations, and the OpenStreetMap places, read from the dev database."""
    psql("""
      CREATE TABLE districts (pcode text PRIMARY KEY, population integer, geom geometry(MultiPolygon, 4326));
      CREATE TABLE places (osm_id text PRIMARY KEY, district_pcode text NOT NULL, lon double precision NOT NULL, lat double precision NOT NULL);
    """)
    in_container(
        f"psql -U {DB_USER} -d {SOURCE_DB} -qX -v ON_ERROR_STOP=1 "
        f"-c '\\copy (SELECT pcode, population, geom FROM districts WHERE geom IS NOT NULL) TO STDOUT' "
        f"| psql -U {DB_USER} -d {STAGING_DB} -qX -v ON_ERROR_STOP=1 -c '\\copy districts FROM STDIN'"
    )
    in_container(
        f"psql -U {DB_USER} -d {SOURCE_DB} -qX -v ON_ERROR_STOP=1 "
        f"-c \"\\copy (SELECT osm_id, district_pcode, lon, lat FROM places WHERE source = 'osm' AND osm_id IS NOT NULL AND lon IS NOT NULL) TO STDOUT\" "
        f"| psql -U {DB_USER} -d {STAGING_DB} -qX -v ON_ERROR_STOP=1 -c '\\copy places FROM STDIN'"
    )


def write_csv(rows: list[dict], name: str, columns: list[str]) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / name
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=columns, extrasaction="ignore")
        w.writeheader()
        w.writerows(rows)
    print(f"  wrote {path.relative_to(ROOT)}  ({len(rows):,} rows)")


# ---------------------------------------------------------------- villages
def _gpkg_envelope_centre(blob: bytes) -> tuple[float, float] | None:
    """Centre of the envelope in a GeoPackage geometry header (all HOT building rows carry one)."""
    if not blob or blob[:2] != b"GP":
        return None
    flags = blob[3]
    env = (flags >> 1) & 7
    if env == 0:
        return None
    order = "<" if flags & 1 else ">"
    minx, maxx, miny, maxy = struct.unpack(order + "dddd", blob[8:40])
    return ((minx + maxx) / 2, (miny + maxy) / 2)


def load_buildings(work: Path) -> int:
    """One point per OpenStreetMap building (the centre of its outline's bounding box)."""
    target = work / "buildings"
    target.mkdir()
    with zipfile.ZipFile(BUILDINGS_ZIP) as z:
        z.extract("buildings.gpkg", target)
    gpkg = target / "buildings.gpkg"
    con = sqlite3.connect(f"file:{gpkg}?mode=ro", uri=True)
    buf = io.StringIO()
    n = skipped = 0
    try:
        for (geom,) in con.execute('SELECT geom FROM "buildings" WHERE geom IS NOT NULL'):
            c = _gpkg_envelope_centre(geom)
            if c is None:
                skipped += 1
                continue
            buf.write(f"{c[0]:.6f},{c[1]:.6f}\n")
            n += 1
        source_rows = con.execute('SELECT count(*) FROM "buildings"').fetchone()[0]
    finally:
        con.close()
    shutil.rmtree(target)
    psql("CREATE TABLE bld (lon double precision, lat double precision);")
    copy_in("bld (lon, lat)", buf.getvalue().encode())
    psql("ALTER TABLE bld ADD COLUMN geom geometry(Point, 4326); UPDATE bld SET geom = ST_SetSRID(ST_MakePoint(lon, lat), 4326); "
         "CREATE INDEX bld_gix ON bld USING gist (geom);")
    print(f"  buildings: {source_rows:,} in the source, {n:,} points loaded, {skipped} without a usable outline")
    return source_rows


def load_worldpop() -> float:
    """WorldPop 2026 100 m constrained grid, cut into 100x100 tiles; cells with people become points."""
    _run(["docker", "cp", str(WORLDPOP_TIF), f"{CONTAINER}:{CONTAINER_TMP}/worldpop.tif"])
    in_container(f"raster2pgsql -s 4326 -t 100x100 -Y 2000 {CONTAINER_TMP}/worldpop.tif public.worldpop "
                 f"| psql -U {DB_USER} -d {STAGING_DB} -qX -v ON_ERROR_STOP=1 > /dev/null")
    psql("""
      CREATE TABLE px AS
        SELECT pc.val::double precision AS val, pc.geom
          FROM worldpop w, LATERAL ST_PixelAsCentroids(w.rast, 1, true) pc
         WHERE pc.val > 0;
      CREATE INDEX px_gix ON px USING gist (geom);
      DROP TABLE worldpop;
    """)
    total = float(psql("SELECT sum(val) FROM px;").strip() or 0)
    cells = int(psql("SELECT count(*) FROM px;").strip())
    print(f"  WorldPop 2026: {cells:,} cells with people, {total:,.0f} people in the grid")
    return total


def load_damage() -> int:
    with DAMAGE_CSV.open(encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    buf = io.StringIO()
    w = csv.writer(buf)
    for r in rows:
        w.writerow([r["event_code"], r["analysis"], r["damage_class"], r["lon"], r["lat"]])
    psql("CREATE TABLE dmg (event_code text, analysis text, cls text, lon double precision, lat double precision);")
    copy_in("dmg (event_code, analysis, cls, lon, lat)", buf.getvalue().encode())
    psql("ALTER TABLE dmg ADD COLUMN geom geometry(Point, 4326); UPDATE dmg SET geom = ST_SetSRID(ST_MakePoint(lon, lat), 4326);")
    return len(rows)


def build_zones() -> None:
    """Each OpenStreetMap place gets the part of its district that is closer to it than to any
    other place of the same district (a Voronoi diagram in metres, clipped to the district).
    A district with one place gives it the whole district."""
    psql(f"""
      CREATE TABLE zones AS
      WITH dp AS (
        SELECT d.pcode, ST_Transform(d.geom, {UTM}) AS dg,
               ST_Collect(ST_Transform(ST_SetSRID(ST_MakePoint(p.lon, p.lat), 4326), {UTM})) AS pts,
               count(*) AS n
          FROM districts d JOIN places p ON p.district_pcode = d.pcode
         GROUP BY d.pcode, d.geom
      ), frame AS (
        SELECT pcode, dg, pts, n, ST_Expand(ST_Envelope(ST_Collect(dg, pts)), 10000) AS box FROM dp
      ), cells AS (
        SELECT pcode, dg, (ST_Dump(ST_VoronoiPolygons(pts, 0, box))).geom AS cell FROM frame WHERE n > 1
        UNION ALL
        SELECT pcode, dg, box FROM frame WHERE n = 1
      )
      SELECT p.osm_id, c.pcode AS district_pcode,
             ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_Intersection(c.cell, c.dg)), 3)) AS zone_utm
        FROM cells c
        JOIN places p ON p.district_pcode = c.pcode
         AND ST_Intersects(c.cell, ST_Transform(ST_SetSRID(ST_MakePoint(p.lon, p.lat), 4326), {UTM}));
      ALTER TABLE zones ADD PRIMARY KEY (osm_id);
      CREATE TABLE zsub AS
        SELECT osm_id, district_pcode, ST_Subdivide(ST_Transform(ST_Segmentize(zone_utm, 500), 4326), 128) AS geom
          FROM zones WHERE NOT ST_IsEmpty(zone_utm);
      CREATE INDEX zsub_gix ON zsub USING gist (geom);
      CREATE TABLE dsub AS SELECT pcode, ST_Subdivide(geom, 128) AS geom FROM districts;
      CREATE INDEX dsub_gix ON dsub USING gist (geom);
    """)


def build_villages(work: Path) -> None:
    """People, OpenStreetMap buildings and UNOSAT damaged structures in each place's nearest-place
    area. People here are the WorldPop 2026 grid sum; the seed scales them so each district adds
    up to its COD-PS 2027 population (apps/api/src/seed/village-estimates.ts). A model estimate,
    never a count."""
    started = time.time()
    create_staging()
    try:
        copy_reference_from_dev()
        counts = psql("SELECT (SELECT count(*) FROM districts), (SELECT count(*) FROM places), (SELECT count(DISTINCT district_pcode) FROM places);").strip()
        print(f"  from the dev database: districts|places|districts with places = {counts}")
        grid_total = load_worldpop()
        source_buildings = load_buildings(work)
        damage_rows = load_damage()
        build_zones()
        print(f"  zones: {psql('SELECT count(*) FROM zones;').strip()} (places without a zone: "
              f"{psql('SELECT count(*) FROM places p WHERE NOT EXISTS (SELECT 1 FROM zones z WHERE z.osm_id = p.osm_id);').strip()})")
        psql("""
          CREATE TABLE zone_px AS SELECT z.osm_id, sum(px.val) AS pop FROM zsub z JOIN px ON ST_Intersects(z.geom, px.geom) GROUP BY z.osm_id;
          CREATE TABLE zone_bld AS SELECT z.osm_id, count(*) AS n FROM zsub z JOIN bld b ON ST_Intersects(z.geom, b.geom) GROUP BY z.osm_id;
          CREATE TABLE dist_px AS SELECT d.pcode, sum(px.val) AS pop FROM dsub d JOIN px ON ST_Intersects(d.geom, px.geom) GROUP BY d.pcode;
          CREATE TABLE dist_bld AS SELECT d.pcode, count(*) AS n FROM dsub d JOIN bld b ON ST_Intersects(d.geom, b.geom) GROUP BY d.pcode;
          CREATE TABLE zone_dmg AS
            SELECT z.osm_id, d.event_code, d.analysis,
                   count(*) FILTER (WHERE d.cls = 'destroyed') AS destroyed, count(*) AS structures
              FROM zsub z JOIN dmg d ON ST_Intersects(z.geom, d.geom) GROUP BY z.osm_id, d.event_code, d.analysis;
        """)
        villages = copy_out("""
          SELECT z.osm_id, z.district_pcode,
                 round(coalesce(p.pop, 0)::numeric, 1) AS grid_people,
                 coalesce(b.n, 0) AS buildings,
                 round((ST_Area(z.zone_utm) / 1e6)::numeric, 2) AS area_km2,
                 round(coalesce(dp.pop, 0)::numeric, 1) AS district_grid_people,
                 coalesce(db.n, 0) AS district_buildings
            FROM zones z
            LEFT JOIN zone_px p ON p.osm_id = z.osm_id
            LEFT JOIN zone_bld b ON b.osm_id = z.osm_id
            LEFT JOIN dist_px dp ON dp.pcode = z.district_pcode
            LEFT JOIN dist_bld db ON db.pcode = z.district_pcode
           ORDER BY z.district_pcode, z.osm_id
        """)
        damage = copy_out("SELECT osm_id, event_code, analysis, destroyed, structures FROM zone_dmg ORDER BY event_code, analysis, osm_id")
        checks = psql("""
          SELECT
            (SELECT round(sum(pop)::numeric) FROM dist_px),
            (SELECT round(sum(pop)::numeric) FROM dist_px WHERE pcode IN (SELECT district_pcode FROM zones)),
            (SELECT round(sum(pop)::numeric) FROM zone_px),
            (SELECT sum(n) FROM dist_bld),
            (SELECT sum(n) FROM dist_bld WHERE pcode IN (SELECT district_pcode FROM zones)),
            (SELECT sum(n) FROM zone_bld),
            (SELECT sum(structures) FROM zone_dmg),
            (SELECT max(abs(z.s - d.pop)) FROM (SELECT district_pcode, sum(pop) s FROM zone_px JOIN zones USING (osm_id) GROUP BY 1) z
                                               JOIN dist_px d ON d.pcode = z.district_pcode);
        """).strip().split("|")
        print(f"  grid people: {checks[0]} inside districts (grid total {grid_total:,.0f}); {checks[1]} in districts with places; "
              f"{checks[2]} in village areas; largest district difference {float(checks[7] or 0):.1f}")
        print(f"  buildings: {checks[3]} inside districts (source {source_buildings:,}); {checks[4]} in districts with places; {checks[5]} in village areas")
        print(f"  UNOSAT damage: {checks[6]} of {damage_rows:,} structures in a village area")
    finally:
        drop_staging()
    write_csv(villages, "village_estimates.csv",
              ["osm_id", "district_pcode", "grid_people", "buildings", "area_km2", "district_grid_people", "district_buildings"])
    write_csv(damage, "village_damage_unosat.csv", ["osm_id", "event_code", "analysis", "destroyed", "structures"])
    print(f"  done in {time.time() - started:.0f} s")


# ---------------------------------------------------------------- floods
FLOOD_EVENT = "FL20240512AFG"
# Layers read from the UNOSAT archive: (kind, place as UNOSAT names it). Analysis extents say which
# area was looked at; flood and mudflow extents are what was seen there.
FLOOD_LAYERS = {
    "PHR_20240514_FloodExtent_BanghlanCity": ("flood", "Baghlan-e-Jadid city"),
    "PHR_20240514_FloodExtent_SouthBanghlan": ("flood", "South of Baghlan-e-Jadid city"),
    "PHR_20240514_MudflowExtent_BurkaDistrict": ("mudflow", "Burka district"),
    "S2_20240515_MudflowExtent_BurkaDistrict": ("mudflow", "Burka district"),
    "PHR_20240514_AnalysisExtent_BanghlanCity": ("analysis_extent", "Baghlan-e-Jadid city"),
    "PHR_20240514_AnalysisExtent_SouthBanghlan": ("analysis_extent", "South of Baghlan-e-Jadid city"),
    "PHR_20240514_AnalysisExtent_BurkaDistrict": ("analysis_extent", "Burka district"),
    "S2_20240515_AnalysisExtent_BurkaDistrict": ("analysis_extent", "Burka district"),
}
SHP_PARTS = (".shp", ".shx", ".dbf", ".prj", ".cpg")
# Simplification in metres (UTM 42N). The emergency map draws the north at about 1 km a pixel and
# MapLibre zooms in a few steps, so 50 m keeps the shapes; parts under 1 ha are left out of the
# drawing. The area figure is UNOSAT's own, from the full outline.
SIMPLIFY_M = 50
MIN_PART_M2 = 10_000


def build_floods(work: Path) -> None:
    """UNOSAT water and mudflow extents of the May 2024 floods (FL20240512AFG), simplified per
    layer, with the districts each one touches. Only these per-area results are
    written; the source outlines stay out of the database."""
    started = time.time()
    folder = work / "flood_shp"
    folder.mkdir()
    with zipfile.ZipFile(FLOOD_SHP_ZIP) as z:
        for info in z.infolist():
            name = Path(info.filename).name
            stem, ext = name.rsplit(".", 1)[0], "." + name.rsplit(".", 1)[-1].lower()
            if stem in FLOOD_LAYERS and ext in SHP_PARTS and info.filename.count("/") <= 1 and ".." not in info.filename:
                (folder / name).write_bytes(z.read(info))
    missing = [s for s in FLOOD_LAYERS if not (folder / f"{s}.shp").exists()]
    if missing:
        raise SystemExit(f"floods: layers missing from the archive: {missing}")
    create_staging()
    try:
        copy_reference_from_dev()
        _run(["docker", "cp", str(folder), f"{CONTAINER}:{CONTAINER_TMP}/flood"])
        psql("CREATE TABLE src (layer text NOT NULL, area_m2 double precision, image_on date, sensor text, geom geometry);")
        for i, stem in enumerate(FLOOD_LAYERS):
            # Each layer into its own table: flood and analysis layers name their columns differently.
            in_container(
                f"shp2pgsql -s 4326 -g geom -W UTF-8 -c {CONTAINER_TMP}/flood/{stem}.shp l{i} "
                f"| psql -U {DB_USER} -d {STAGING_DB} -qX -v ON_ERROR_STOP=1 >/dev/null"
            )
            cols = set(psql(f"SELECT column_name FROM information_schema.columns WHERE table_name = 'l{i}';").split())
            date_col = "sensor_dat" if "sensor_dat" in cols else "sensordate"
            sensor_col = "d_sensor_i" if "d_sensor_i" in cols else "d_sensorid"
            psql(f"INSERT INTO src SELECT '{stem}', area_m2::float8, {date_col}::date, {sensor_col}::text, geom FROM l{i}; DROP TABLE l{i};")
        # Memory: GEOS overlay (MakeValid, Union) on the full Burka mudflow outline (the 28 MB layer)
        # was killed by the out-of-memory killer on 21 Nov and restarted the shared database.
        # So the full outlines only go through light, point-by-point steps (dump, transform, area,
        # Douglas-Peucker simplify); GEOS only ever sees the small simplified result.
        psql(f"""
          CREATE TABLE parts AS
            SELECT layer, (d).path[1] AS part, ST_Transform((d).geom, {UTM}) AS g FROM (SELECT layer, ST_Dump(geom) AS d FROM src) x;
          CREATE TABLE parts_s AS
            SELECT layer, part, ST_Area(g) AS m2, ST_NPoints(g) AS points,
                   CASE WHEN ST_Area(g) >= {MIN_PART_M2} THEN ST_Simplify(g, {SIMPLIFY_M}, true) END AS s
              FROM parts;
          DROP TABLE parts;
          CREATE TABLE ext AS
            SELECT x.layer, x.features, x.source_m2, x.image_on, x.sensor, p.m2, p.points, p.parts, p.drawn_parts,
                   -- ReducePrecision puts every point, new crossings included, on the 5-decimal grid the
                   -- GeoJSON is written at, and keeps the outline valid there.
                   ST_Multi(ST_CollectionExtract(ST_ReducePrecision(ST_MakeValid(ST_Transform(p.s, 4326)), 0.00001), 3)) AS geom
              FROM (SELECT layer, count(*) AS features, sum(area_m2) AS source_m2, min(image_on) AS image_on, min(sensor) AS sensor
                      FROM src GROUP BY layer) x
              JOIN (SELECT layer, sum(m2) AS m2, sum(points) AS points, count(*) AS parts, count(s) AS drawn_parts,
                           ST_Collect(s) FILTER (WHERE s IS NOT NULL AND NOT ST_IsEmpty(s)) AS s
                      FROM parts_s GROUP BY layer) p USING (layer);
        """)
        rows = copy_out(f"""
          SELECT e.layer, e.features, e.image_on, e.sensor, e.parts, e.drawn_parts,
                 round((e.m2 / 1e6)::numeric, 3) AS area_km2,
                 round((e.source_m2 / 1e6)::numeric, 3) AS source_km2,
                 round((ST_Area(ST_Transform(e.geom, {UTM})) / 1e6)::numeric, 3) AS drawn_km2,
                 e.points AS source_points, ST_NPoints(e.geom) AS points,
                 (SELECT string_agg(d.pcode, ' ' ORDER BY d.pcode) FROM districts d WHERE ST_Intersects(d.geom, e.geom)) AS districts,
                 ST_IsValid(ST_GeomFromGeoJSON(ST_AsGeoJSON(e.geom, 5))) AS valid,
                 ST_AsGeoJSON(e.geom, 5) AS geojson
            FROM ext e
           ORDER BY e.layer
        """)
    finally:
        drop_staging()
    bad = [r["layer"] for r in rows if r["valid"] != "t"]
    if bad:
        sys.exit(f"floods: outline not valid at 5 decimals: {', '.join(bad)}")
    out = []
    for r in rows:
        kind, place = FLOOD_LAYERS[r["layer"]]
        # The published area is UNOSAT's own (Area_m2 of the full outline); the sum of the dumped
        # parts is printed as a check (it runs high where parts overlap).
        out.append({**r, "area_km2": r["source_km2"], "parts_km2": r["area_km2"], "event_code": FLOOD_EVENT, "kind": kind, "place": place,
                    "sensor": "Sentinel-2" if r["layer"].startswith("S2_") else "Pleiades"})
        print(f"  {r['layer']}: {r['features']} feature(s), {r['parts']} parts ({r['drawn_parts']} drawn), {r['source_points']} → {r['points']} points, "
              f"UNOSAT area {r['source_km2']} km² (parts add up to {r['area_km2']}; drawn {r['drawn_km2']}), image {r['image_on']} ({r['sensor']}), "
              f"districts {r['districts']}, {len(r['geojson']):,} bytes")
    write_csv(out, "flood_extents_unosat.csv",
              ["event_code", "layer", "kind", "place", "sensor", "image_on", "area_km2", "parts_km2", "drawn_km2", "points", "districts", "geojson"])
    print(f"  done in {time.time() - started:.0f} s")


# ---------------------------------------------------------------- risk (CLIMADA points)
CLIMADA_FLOOD_CSV = DATA / "06_hazards/floods/climada-flood-dataset/afghanistan-admin1-flood.csv"
CLIMADA_QUAKE_CSV = DATA / "06_hazards/earthquakes/climada-earthquake-dataset/afghanistan-admin1-earthquake.csv"
# CLIMADA flood points sit on a grid of about 0.00225 degrees (250 m); each listed point was
# flooded in at least one flood the Global Flood Database saw from 2000 to 2018.
KM_PER_DEGREE = 111.32


def _climada_points(path: Path, indicator: str) -> list[tuple[float, float, float]]:
    """lon, lat, value rows of a CLIMADA HDX file (the second line is HXL tags)."""
    out: list[tuple[float, float, float]] = []
    with path.open(newline="", encoding="utf-8") as f:
        r = csv.DictReader(f)
        for row in r:
            if row["country_name"].startswith("#"):
                continue
            if row["country_name"] != "Afghanistan" or row["indicator"] != indicator:
                raise SystemExit(f"risk: unexpected row in {path.name}: {row}")
            out.append((float(row["longitude"]), float(row["latitude"]), float(row["value"])))
    return out


def _grid_step(values: list[float]) -> float:
    """The grid spacing: the mean of the small gaps between neighbouring distinct coordinates."""
    v = sorted(set(values))
    gaps = [b - a for a, b in zip(v, v[1:]) if 0 < b - a < 0.003]
    return sum(gaps) / len(gaps)


def build_risk(work: Path) -> None:  # noqa: ARG001 (no archive to extract)
    """Per-district CLIMADA hazard figures on the 457 districts: the area flooded at least once
    in 2000-2018 (from the listed flood points) and the strongest modelled shaking of past
    earthquakes (the highest point value inside the district). Only per-district results leave."""
    started = time.time()
    floods = _climada_points(CLIMADA_FLOOD_CSV, "flood")
    quakes = _climada_points(CLIMADA_QUAKE_CSV, "earthquake")
    if any(v != 1.0 for _, _, v in floods):
        raise SystemExit("risk: CLIMADA flood points are expected to be 1 (flooded)")
    unique = {(lon, lat) for lon, lat, _ in floods}
    step = (_grid_step([lat for _, lat, _ in floods]) + _grid_step([lon for lon, _, _ in floods])) / 2
    print(f"  CLIMADA flood: {len(floods):,} points ({len(unique):,} distinct), grid about {step:.6f} degrees; "
          f"earthquake: {len(quakes):,} points, MMI {min(v for *_, v in quakes)} to {max(v for *_, v in quakes)}")
    create_staging()
    try:
        copy_reference_from_dev()
        psql("""
          CREATE TABLE flood_pts (lon double precision, lat double precision);
          CREATE TABLE quake_pts (lon double precision, lat double precision, mmi double precision);
        """)
        copy_in("flood_pts (lon, lat)", "".join(f"{lon},{lat}\n" for lon, lat in sorted(unique)).encode())
        copy_in("quake_pts (lon, lat, mmi)", "".join(f"{lon},{lat},{v}\n" for lon, lat, v in quakes).encode())
        psql("""
          CREATE TABLE dsub AS SELECT pcode, ST_Subdivide(geom, 128) AS geom FROM districts;
          CREATE INDEX dsub_gix ON dsub USING gist (geom);
          CREATE TABLE fp AS SELECT (SELECT s.pcode FROM dsub s WHERE ST_Intersects(s.geom, ST_SetSRID(ST_MakePoint(lon, lat), 4326)) LIMIT 1) AS pcode, lat FROM flood_pts;
          CREATE TABLE qp AS SELECT (SELECT s.pcode FROM dsub s WHERE ST_Intersects(s.geom, ST_SetSRID(ST_MakePoint(lon, lat), 4326)) LIMIT 1) AS pcode, mmi FROM quake_pts;
        """)
        check = psql("SELECT (SELECT count(*) FROM fp WHERE pcode IS NULL), (SELECT count(*) FROM qp WHERE pcode IS NULL);").strip()
        print(f"  points outside every district (flood|earthquake): {check}")
        rows = copy_out(f"""
          SELECT d.pcode,
                 coalesce(f.cells, 0) AS flood_cells,
                 round(coalesce(f.km2, 0)::numeric, 2) AS flood_km2,
                 coalesce(q.points, 0) AS quake_points,
                 q.mmi_max AS quake_mmi_max
            FROM districts d
            LEFT JOIN (SELECT pcode, count(*) AS cells,
                              sum(({step} * {KM_PER_DEGREE}) * ({step} * {KM_PER_DEGREE}) * cos(radians(lat))) AS km2
                         FROM fp WHERE pcode IS NOT NULL GROUP BY pcode) f ON f.pcode = d.pcode
            LEFT JOIN (SELECT pcode, count(*) AS points, max(mmi) AS mmi_max FROM qp WHERE pcode IS NOT NULL GROUP BY pcode) q ON q.pcode = d.pcode
           ORDER BY d.pcode
        """)
    finally:
        drop_staging()
    no_quake = [r["pcode"] for r in rows if r["quake_points"] == "0"]
    print(f"  {len(rows)} districts; flooded cells {sum(int(r['flood_cells']) for r in rows):,} "
          f"(about {sum(float(r['flood_km2']) for r in rows):,.0f} km2) in {sum(1 for r in rows if r['flood_cells'] != '0')} districts; "
          f"districts with no earthquake grid point inside: {len(no_quake)} {' '.join(no_quake)}")
    write_csv(rows, "risk_districts_climada.csv", ["pcode", "flood_cells", "flood_km2", "quake_points", "quake_mmi_max"])
    print(f"  done in {time.time() - started:.0f} s")


BUILDERS = {"villages": build_villages, "floods": build_floods, "risk": build_risk}


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("table", choices=sorted(BUILDERS))
    ap.add_argument("--work", type=Path, help="directory for extracted archives (a new temporary directory inside it is used)")
    args = ap.parse_args()
    parent = args.work.resolve() if args.work else None
    if parent:
        parent.mkdir(parents=True, exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix=f"rl-{args.table}-", dir=parent))
    try:
        print(f"[{args.table}]")
        BUILDERS[args.table](work)
    finally:
        shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    main()
