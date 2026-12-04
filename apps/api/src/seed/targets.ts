/**
 * Demo emergency: the real 31 Aug 2025 Kunar–Nangarhar M6.0 earthquake.
 * District damage figures are OCHA's. Delivered/promised amounts are the
 * illustrative ledger from design/sample_data.txt; the seed must reproduce
 * them exactly (checked by demo-plan.spec.ts and the e2e grid test).
 */

export type GridKey = 'tent' | 'esk' | 'food' | 'hyg' | 'blanket' | 'cash';

export const GRID_KEYS: readonly GridKey[] = ['tent', 'esk', 'food', 'hyg', 'blanket', 'cash'];

export const ITEM_BY_KEY: Record<GridKey, string> = {
  tent: 'SHL-TENT-FAM',
  esk: 'SHL-ESK',
  food: 'FOOD-BASKET-1M',
  hyg: 'WASH-HYG-KIT',
  blanket: 'NFI-BLANKET',
  cash: 'CASH-MPC',
};

export interface DemoFigures {
  killed: number;
  injured: number;
  families: number;
  people: number;
  homesDestroyed: number;
  homesDamaged: number;
}

export interface DemoDistrict {
  pcode: string;
  name: string;
  province: 'Kunar' | 'Nangarhar' | 'Laghman';
  population: number;
  figures: DemoFigures;
  /** [delivered, promised] per grid item. */
  cells: Record<GridKey, [number, number]>;
}

export const DEMO_EMERGENCY = {
  slug: 'kunar-nangarhar-earthquake-2025',
  title: 'Kunar–Nangarhar earthquake',
  hazard: 'earthquake' as const,
  status: 'active' as const,
  glide: 'EQ-2025-000153-AFG',
  usgsId: 'us7000qsvj',
  startedOn: '2025-08-31',
  epicentre: { lon: 70.8087, lat: 34.7106 },
  description:
    'A magnitude 6.0 earthquake struck eastern Afghanistan at 23:47 local time on 31 August 2025, with its epicentre near Noorgal in Kunar. ' +
    'OCHA recorded 1,986 people killed, 3,644 injured and 8,573 families affected in 17 districts of Kunar, Nangarhar and Laghman; 6,340 homes were destroyed and 2,227 damaged. ' +
    'Damage figures are OCHA incident data. Deliveries, promises and organisation activity shown with this emergency are demo data.',
  sources: [
    { label: 'GLIDE EQ-2025-000153-AFG', url: 'https://glidenumber.net/glide/public/search/details.jsp?glide=EQ-2025-000153-AFG' },
    { label: 'USGS event us7000qsvj', url: 'https://earthquake.usgs.gov/earthquakes/eventpage/us7000qsvj' },
    { label: 'OCHA Afghanistan natural disaster incidents (HDX)', url: 'https://data.humdata.org/dataset/afghanistan-natural-disaster-incidents' },
  ],
  totals: { killed: 1986, injured: 3644, families: 8573, people: 60011, homesDestroyed: 6340, homesDamaged: 2227 },
};

export const DEMO_DISTRICTS: readonly DemoDistrict[] = [
  { pcode: 'AF1514', name: 'Noorgal', province: 'Kunar', population: 56209, figures: { killed: 1619, injured: 2763, families: 4551, people: 31857, homesDestroyed: 4551, homesDamaged: 0 }, cells: { tent: [1373, 171], esk: [0, 0], food: [2555, 609], hyg: [1859, 65], blanket: [9669, 170], cash: [315, 79] } },
  { pcode: 'AF1509', name: 'Chawkay', province: 'Kunar', population: 85532, figures: { killed: 340, injured: 659, families: 1863, people: 13041, homesDestroyed: 1047, homesDamaged: 816 }, cells: { tent: [517, 111], esk: [377, 25], food: [1519, 292], hyg: [1363, 268], blanket: [5540, 1818], cash: [442, 399] } },
  { pcode: 'AF0612', name: 'Dara-e-Nur', province: 'Nangarhar', population: 61773, figures: { killed: 10, injured: 52, families: 998, people: 6986, homesDestroyed: 369, homesDamaged: 629 }, cells: { tent: [142, 13], esk: [131, 48], food: [769, 45], hyg: [531, 159], blanket: [2393, 546], cash: [99, 14] } },
  { pcode: 'AF1510', name: 'Khas Kunar', province: 'Kunar', population: 82999, figures: { killed: 0, injured: 83, families: 509, people: 3563, homesDestroyed: 143, homesDamaged: 360 }, cells: { tent: [20, 24], esk: [10, 28], food: [256, 57], hyg: [131, 101], blanket: [858, 124], cash: [0, 66] } },
  { pcode: 'AF1504', name: 'Narang', province: 'Kunar', population: 95304, figures: { killed: 0, injured: 34, families: 189, people: 1323, homesDestroyed: 35, homesDamaged: 154 }, cells: { tent: [25, 6], esk: [74, 37], food: [171, 18], hyg: [153, 7], blanket: [656, 7], cash: [84, 36] } },
  { pcode: 'AF1505', name: 'Sarkani', province: 'Kunar', population: 87435, figures: { killed: 0, injured: 23, families: 143, people: 1001, homesDestroyed: 70, homesDamaged: 73 }, cells: { tent: [58, 12], esk: [47, 12], food: [143, 0], hyg: [134, 9], blanket: [572, 0], cash: [93, 16] } },
  { pcode: 'AF1513', name: 'Chapa Darah', province: 'Kunar', population: 75379, figures: { killed: 5, injured: 22, families: 86, people: 602, homesDestroyed: 61, homesDamaged: 25 }, cells: { tent: [5, 0], esk: [0, 4], food: [38, 17], hyg: [11, 8], blanket: [102, 1], cash: [0, 3] } },
  { pcode: 'AF0704', name: 'Alingar', province: 'Laghman', population: 229047, figures: { killed: 0, injured: 0, families: 73, people: 511, homesDestroyed: 18, homesDamaged: 55 }, cells: { tent: [7, 0], esk: [21, 1], food: [55, 7], hyg: [48, 1], blanket: [202, 40], cash: [22, 14] } },
  { pcode: 'AF0606', name: 'Kuz Kunar', province: 'Nangarhar', population: 146736, figures: { killed: 0, injured: 0, families: 69, people: 483, homesDestroyed: 33, homesDamaged: 36 }, cells: { tent: [10, 2], esk: [3, 3], food: [42, 16], hyg: [20, 3], blanket: [115, 16], cash: [0, 10] } },
  { pcode: 'AF0705', name: 'Dawlat Shah', province: 'Laghman', population: 55353, figures: { killed: 0, injured: 0, families: 30, people: 210, homesDestroyed: 0, homesDamaged: 30 }, cells: { tent: [0, 0], esk: [0, 3], food: [6, 4], hyg: [3, 5], blanket: [18, 18], cash: [0, 0] } },
  { pcode: 'AF0701', name: 'Mehtarlam', province: 'Laghman', population: 333619, figures: { killed: 0, injured: 0, families: 23, people: 161, homesDestroyed: 6, homesDamaged: 17 }, cells: { tent: [6, 0], esk: [14, 3], food: [23, 0], hyg: [23, 0], blanket: [92, 0], cash: [14, 3] } },
  { pcode: 'AF0703', name: 'Alishang', province: 'Laghman', population: 158319, figures: { killed: 0, injured: 0, families: 16, people: 112, homesDestroyed: 0, homesDamaged: 16 }, cells: { tent: [0, 0], esk: [8, 0], food: [15, 1], hyg: [12, 0], blanket: [57, 1], cash: [7, 0] } },
  { pcode: 'AF0601', name: 'Jalalabad', province: 'Nangarhar', population: 378067, figures: { killed: 0, injured: 1, families: 8, people: 56, homesDestroyed: 3, homesDamaged: 5 }, cells: { tent: [3, 0], esk: [4, 0], food: [8, 0], hyg: [8, 0], blanket: [32, 0], cash: [5, 1] } },
  { pcode: 'AF1501', name: 'Asadabad', province: 'Kunar', population: 101649, figures: { killed: 8, injured: 0, families: 7, people: 49, homesDestroyed: 2, homesDamaged: 5 }, cells: { tent: [2, 0], esk: [3, 0], food: [7, 0], hyg: [6, 0], blanket: [28, 0], cash: [5, 0] } },
  { pcode: 'AF0602', name: 'Behsud', province: 'Nangarhar', population: 377374, figures: { killed: 0, injured: 0, families: 4, people: 28, homesDestroyed: 1, homesDamaged: 3 }, cells: { tent: [0, 0], esk: [2, 0], food: [4, 0], hyg: [3, 0], blanket: [16, 0], cash: [3, 0] } },
  { pcode: 'AF1507', name: 'Darah-e-Pech', province: 'Kunar', population: 155992, figures: { killed: 3, injured: 5, families: 3, people: 21, homesDestroyed: 1, homesDamaged: 2 }, cells: { tent: [0, 0], esk: [1, 0], food: [3, 0], hyg: [3, 0], blanket: [12, 0], cash: [1, 0] } },
  { pcode: 'AF1503', name: 'Watapor', province: 'Kunar', population: 77212, figures: { killed: 1, injured: 2, families: 1, people: 7, homesDestroyed: 0, homesDamaged: 1 }, cells: { tent: [0, 0], esk: [0, 0], food: [1, 0], hyg: [1, 0], blanket: [4, 0], cash: [0, 0] } },
];

/** Grid catalogue settings agreed for the demo (contract "Demo seed factors"). Unit costs are the design's draft values; cash has none yet. */
export const GRID_ITEM_SETTINGS: Record<string, { shortName: string; icon: string; needRule: string; needFactor: number; sortOrder: number; unit: string; unitCostUsdCents: number | null; standard: string; name?: string }> = {
  'SHL-TENT-FAM': { shortName: 'Tent', icon: 'tent', needRule: 'per_destroyed_home', needFactor: 1, sortOrder: 1, unit: 'tent', unitCostUsdCents: 19000, standard: '1 per family whose home was destroyed; Sphere 3.5 m² covered space per person' },
  'SHL-ESK': { shortName: 'Repair kit', icon: 'kit', needRule: 'per_damaged_home', needFactor: 1, sortOrder: 2, unit: 'kit', unitCostUsdCents: 9500, standard: '1 per family whose home was damaged', name: 'Shelter repair kit' },
  'FOOD-BASKET-1M': { shortName: 'Food', icon: 'food', needRule: 'per_family', needFactor: 1, sortOrder: 3, unit: 'basket', unitCostUsdCents: 6800, standard: '1 per affected family per month; contents set by FSAC (Sphere 2,100 kcal per person per day)' },
  'WASH-HYG-KIT': { shortName: 'Hygiene', icon: 'hygiene', needRule: 'per_family', needFactor: 1, sortOrder: 4, unit: 'kit', unitCostUsdCents: 3200, standard: '1 per affected family per month' },
  'NFI-BLANKET': { shortName: 'Blanket', icon: 'blanket', needRule: 'per_family', needFactor: 4, sortOrder: 5, unit: 'blanket', unitCostUsdCents: 900, standard: '4 per affected family' },
  'CASH-MPC': { shortName: 'Cash', icon: 'cash', needRule: 'per_family', needFactor: 1, sortOrder: 6, unit: 'transfer', unitCostUsdCents: null, standard: '1 transfer per affected family; value from the CVWG minimum expenditure basket (not set yet)' },
};

/** Draft catalogue entries (not in the grid). HLTH-MHT-CONSULT is approved as a service so health teams can report. */
export const OTHER_ITEM_SETTINGS: Record<string, { shortName: string; icon: string; needRule: string; needFactor: number; sortOrder: number; status: 'draft' | 'approved' }> = {
  'FOOD-RTE-3D': { shortName: 'Ready food', icon: 'food', needRule: 'per_family', needFactor: 1, sortOrder: 10, status: 'draft' },
  'NFI-WINTER-KIT': { shortName: 'Winter kit', icon: 'winter', needRule: 'per_destroyed_home_person', needFactor: 1, sortOrder: 11, status: 'draft' },
  'NFI-BOOTS': { shortName: 'Boots', icon: 'winter', needRule: 'per_destroyed_home_person', needFactor: 1, sortOrder: 12, status: 'draft' },
  'WINT-HEAT-1M': { shortName: 'Heating', icon: 'heat', needRule: 'per_family', needFactor: 1, sortOrder: 13, status: 'draft' },
  'WASH-WATER': { shortName: 'Water', icon: 'water', needRule: 'per_person', needFactor: 15, sortOrder: 14, status: 'draft' },
  'WASH-LATRINE': { shortName: 'Latrine', icon: 'water', needRule: 'per_family', needFactor: 1, sortOrder: 15, status: 'draft' },
  'HLTH-MHT-CONSULT': { shortName: 'Health visit', icon: 'health', needRule: 'service', needFactor: 0, sortOrder: 16, status: 'approved' },
};
