# 01 · Admin boundaries

OCHA Common Operational Dataset, administrative boundaries (COD-AB), version v04, valid from 23 June 2026.
34 provinces (admin 1), 457 districts (admin 2), 8 regions. P-codes here are the spine every other table joins to.

- `cod-ab-afg/afg_admin_boundaries.xlsx`: gazetteer tables (names in English and Dari/Pashto, P-codes, areas, old 2021 P-codes).
- `cod-ab-afg/afg_admin_boundaries.geojson.zip`: polygons and lines.
- Clean tables: `../processed/admin_provinces.csv`, `../processed/admin_districts.csv`.

Note: many older datasets use the earlier 401-district P-codes. The `district_pcode_pre_2026` column in `admin_districts.csv` is the start of a crosswalk.
