// OCHA Afghanistan regions by province pcode (COD-AB), used for breadcrumbs ("Eastern region").
const REGION_BY_PROVINCE: Record<string, string> = {
  AF01: 'Central', AF02: 'Central', AF03: 'Central', AF04: 'Central', AF05: 'Central', AF08: 'Central',
  AF06: 'Eastern', AF07: 'Eastern', AF15: 'Eastern', AF16: 'Eastern',
  AF09: 'North-eastern', AF17: 'North-eastern', AF18: 'North-eastern', AF19: 'North-eastern',
  AF20: 'Northern', AF21: 'Northern', AF22: 'Northern', AF28: 'Northern', AF29: 'Northern',
  AF10: 'Central Highlands', AF24: 'Central Highlands',
  AF11: 'South-eastern', AF12: 'South-eastern', AF13: 'South-eastern', AF14: 'South-eastern',
  AF25: 'Southern', AF26: 'Southern', AF27: 'Southern', AF30: 'Southern', AF34: 'Southern',
  AF23: 'Western', AF31: 'Western', AF32: 'Western', AF33: 'Western',
};

/** "Eastern region" when every district is in one region, otherwise "Several regions". */
export function regionLabel(districtPcodes: string[]): string | null {
  const regions = new Set(districtPcodes.map((p) => REGION_BY_PROVINCE[p.slice(0, 4)]).filter(Boolean));
  if (regions.size === 0) return null;
  if (regions.size === 1) return `${[...regions][0]} region`;
  return 'Several regions';
}
