// Sample data: a complete G+3 residential block, positioned mid-construction relative to
// "today" so the dashboards always show live-looking work.

import { computeSchedule, fromDays, toDays, addDays, makeCalendar } from '../public/js/schedule.js';
import { buildSampleDrawings } from './drawings.js';
import { ledgerPosition } from '../public/js/labour.js';
import { prepareBill, mbQty } from '../public/js/billing.js';
import { QC_DEFAULTS, workdayAdder } from '../public/js/qc.js';
import { GATE_DEFAULTS } from '../public/js/gates.js';

export const PERMISSIONS = [
  { key: 'schedule', label: 'Edit schedule & tasks' },
  { key: 'workorders', label: 'Manage work orders' },
  { key: 'workforce', label: 'Manage workforce' },
  { key: 'inventory', label: 'Manage inventory & issue stock' },
  { key: 'purchasing', label: 'Raise & receive purchase orders' },
  { key: 'receive', label: 'Receive deliveries against purchase orders (goods receipt)' },
  { key: 'vendors', label: 'Manage vendors & price lists' },
  { key: 'drawings', label: 'Upload & revise drawings' },
  { key: 'drawings_review', label: 'Approve or reject drawings' },
  { key: 'drawings_comment', label: 'Comment on drawings' },
  { key: 'sitelog', label: 'Write the daily site diary (attendance, materials used, weather)' },
  { key: 'measure', label: 'Record measurements in the measurement book' },
  { key: 'billing', label: 'Manage subcontracts and prepare RA bills' },
  { key: 'indent', label: 'Raise material indents (requests for materials, approved before ordering)' },
  { key: 'qc', label: 'Record QC inspections (pass or fail completed work)' },
  { key: 'manage', label: 'Manage the team: assign owners & action items, approve purchase orders over the limit' },
  { key: 'admin', label: 'Administer users, roles & project settings' }, // used in "isn't allowed to …" messages
];

export const DEFAULT_ROLES = [
  { id: 'admin', name: 'Administrator', description: 'Everything, including Admin (users, roles, project settings).', permissions: PERMISSIONS.map((p) => p.key) },
  { id: 'project_manager', name: 'Project manager', description: 'Runs the site: assigns owners and action items, approves large purchase orders, plus schedule, work orders, workforce, inventory, purchasing, vendors, drawing approval and the site diary.', permissions: ['schedule', 'workorders', 'workforce', 'inventory', 'purchasing', 'receive', 'vendors', 'drawings_review', 'drawings_comment', 'sitelog', 'measure', 'billing', 'qc', 'indent', 'manage'] },
  { id: 'planner', name: 'Planner', description: 'Schedule & tasks (prerequisites, durations) and work orders.', permissions: ['schedule', 'workorders', 'drawings_comment'] },
  { id: 'civil_engineer', name: 'Civil engineer', description: 'Schedule & tasks, work orders, reviewing/approving drawings, and QC inspections.', permissions: ['schedule', 'workorders', 'drawings_review', 'drawings_comment', 'measure', 'qc', 'indent'] },
  { id: 'architect', name: 'Architect', description: 'Architectural plans: uploads and revises drawings.', permissions: ['drawings', 'drawings_comment'] },
  { id: 'site_supervisor', name: 'Site supervisor', description: 'Site diary (attendance, materials used, weather), work orders, issuing stock.', permissions: ['workorders', 'inventory', 'drawings_comment', 'sitelog', 'measure', 'indent'] },
  { id: 'labour_manager', name: 'Labour manager', description: 'Workforce (crews, day rates) and timesheets in the site diary.', permissions: ['workforce', 'sitelog'] },
  { id: 'storekeeper', name: 'Storekeeper', description: 'Inventory: stock counts, receiving deliveries, issuing and logging material movements.', permissions: ['inventory', 'receive', 'indent'] },
  { id: 'procurement', name: 'Procurement', description: 'Purchase orders and vendors (price lists, deliveries).', permissions: ['inventory', 'purchasing', 'receive', 'vendors', 'indent'] },
  { id: 'viewer', name: 'Viewer', description: 'Read-only access to every tab (e.g. the client).', permissions: [] },
];

// Which tasks are held up by which kind of weather.
export const WEATHER_TYPES = {
  concrete: 'Concrete pours — rain, frost or extreme heat',
  earthworks: 'Earthworks — heavy rain',
  roofing: 'Roofing & waterproofing — any rain or strong wind',
  external: 'External finishes — rain or cold',
  lifting: 'Crane lifts & steel — strong wind',
};

const PHASES = [
  ['PRE', 'Pre-construction & approvals'],
  ['SITE', 'Site preparation & earthworks'],
  ['FND', 'Foundations'],
  ['STR', 'Superstructure'],
  ['ENV', 'Masonry & building envelope'],
  ['MEP', 'Mechanical, electrical & plumbing'],
  ['FIN', 'Interior finishes'],
  ['EXT', 'External works'],
  ['HND', 'Testing, commissioning & handover'],
];

// sku, name, category, unit, unitCost (₹), reorderLevel, target on-hand, location
const ITEMS = [
  ['MAT-001', 'OPC 53 grade cement, 50 kg', 'Cement & binders', 'bag', 345, 300, 260, 'Cement godown'],
  ['MAT-002', 'TMT bar 12 mm, Fe 500D', 'Steel', 'MT', 58500, 5, 7.5, 'Steel yard'],
  ['MAT-003', 'TMT bar 16 mm, Fe 500D', 'Steel', 'MT', 57800, 5, 6.2, 'Steel yard'],
  ['MAT-004', 'Ready-mix concrete M25', 'Concrete', 'cum', 5600, 0, 0, 'Delivered to pour'],
  ['MAT-005', 'Plastering sand (M-sand)', 'Aggregates', 'cum', 2120, 20, 34, 'Bay 1'],
  ['MAT-006', 'Coarse aggregate 20 mm', 'Aggregates', 'cum', 1590, 15, 22, 'Bay 2'],
  ['MAT-007', 'AAC block 600×200×200 mm', 'Masonry', 'nos', 95, 3000, 2400, 'Block yard'],
  ['MAT-008', 'Binding wire 18 gauge', 'Steel', 'kg', 82, 150, 380, 'Store A'],
  ['MAT-009', 'Shuttering plywood 12 mm (8×4 ft)', 'Formwork', 'sheet', 1650, 30, 85, 'Formwork yard'],
  ['MAT-010', 'APP waterproofing membrane 3 mm (10 sqm)', 'Waterproofing', 'roll', 2850, 10, 0, 'Store A'],
  ['MAT-011', 'PVC conduit 25 mm (3 m)', 'Electrical', 'length', 92, 200, 120, 'Store B'],
  ['MAT-012', 'FR copper wire 2.5 sq mm (90 m)', 'Electrical', 'coil', 2450, 30, 8, 'Store B'],
  ['MAT-013', 'CPVC pipe 25 mm (3 m)', 'Plumbing', 'length', 420, 60, 40, 'Store B'],
  ['MAT-014', 'uPVC SWR pipe 110 mm (6 m)', 'Plumbing', 'length', 1150, 20, 26, 'Pipe rack'],
  ['MAT-015', 'Vitrified floor tile 600×600 (box of 4)', 'Finishes', 'box', 880, 150, 0, 'Store C'],
  ['MAT-016', 'Ceramic wall tile 300×450 (box)', 'Finishes', 'box', 620, 80, 0, 'Store C'],
  ['MAT-017', 'Gypsum plaster, 25 kg', 'Finishes', 'bag', 380, 150, 0, 'Store C'],
  ['MAT-018', 'Interior emulsion paint (20 L)', 'Finishes', 'pail', 4800, 20, 6, 'Paint store'],
  ['MAT-019', 'uPVC sliding window with mesh', 'Doors & windows', 'set', 18500, 0, 0, '—'],
  ['MAT-020', 'Flush door with frame', 'Doors & windows', 'set', 9500, 0, 0, '—'],
  ['MAT-021', 'MS sprinkler pipe 25 mm (6 m)', 'Fire protection', 'length', 1350, 30, 0, 'Pipe rack'],
  ['MAT-022', 'Diesel (DG set & plant)', 'Consumables', 'L', 92, 500, 1450, 'Fuel bowser'],
];

// Allowed wastage % for the consumption check, and how much finished work in the sample really used
// (1.045 = 4.5% over plan). Cement and AAC blocks come out over their allowance; steel within it.
const WASTAGE = { 'MAT-001': 2, 'MAT-002': 3, 'MAT-003': 3, 'MAT-004': 2, 'MAT-005': 5, 'MAT-006': 5, 'MAT-007': 5 };
const OVERUSE = { 'MAT-001': 1.045, 'MAT-002': 1.025, 'MAT-003': 1.02, 'MAT-004': 1.015, 'MAT-005': 1.03, 'MAT-006': 1.04, 'MAT-007': 1.065 };

// HSN code and GST rate per material. Sample values — check the current rate before relying on them.
const GST_BY_SKU = {
  'MAT-001': ['2523', 18],
  'MAT-002': ['7214', 18],
  'MAT-003': ['7214', 18],
  'MAT-004': ['3824', 18],
  'MAT-005': ['2505', 5],
  'MAT-006': ['2517', 5],
  'MAT-007': ['6810', 18],
  'MAT-008': ['7217', 18],
  'MAT-009': ['4412', 18],
  'MAT-010': ['6807', 18],
  'MAT-011': ['3917', 18],
  'MAT-012': ['8544', 18],
  'MAT-013': ['3917', 18],
  'MAT-014': ['3917', 18],
  'MAT-015': ['6907', 18],
  'MAT-016': ['6907', 18],
  'MAT-017': ['2520', 18],
  'MAT-018': ['3209', 18],
  'MAT-019': ['3925', 18],
  'MAT-020': ['4418', 18],
  'MAT-021': ['7306', 18],
  'MAT-022': ['2710', 0],
};

// no, phase, name, duration (days), prerequisites, labour/subcontract budget, materials {sku: qty}
const TASKS = [
  ['T-000', 'PRE', 'Contract award & project kickoff (milestone)', 0, [], 0, {}],
  ['T-001', 'PRE', 'Site survey, contour & setting out', 5, ['T-000'], 145000, {}],
  ['T-002', 'PRE', 'Geotechnical soil investigation', 10, ['T-000'], 310000, {}],
  ['T-003', 'PRE', 'Structural & architectural design sign-off (IS 456 / IS 1893)', 20, ['T-002'], 925000, {}],
  ['T-004', 'PRE', 'Building plan sanction & statutory approvals (commencement certificate)', 25, ['T-003'], 395000, {}],
  ['T-005', 'PRE', 'Site mobilisation (barricading, site office, labour camp, temporary power)', 7, ['T-001', 'T-004'], 570000, { 'MAT-022': 800 }],
  ['T-006', 'SITE', 'Site clearing & grubbing', 4, ['T-005'], 200000, { 'MAT-022': 400 }],
  ['T-007', 'SITE', 'Bulk excavation for foundations', 10, ['T-006'], 835000, { 'MAT-022': 1500 }],
  ['T-008', 'FND', 'Anti-termite treatment & lean concrete (PCC)', 4, ['T-007'], 165000, { 'MAT-001': 120, 'MAT-005': 15, 'MAT-006': 30 }],
  ['T-009', 'FND', 'Footing reinforcement & shuttering', 8, ['T-008'], 460000, { 'MAT-002': 6, 'MAT-003': 10, 'MAT-008': 150, 'MAT-009': 60 }],
  ['T-010', 'FND', 'Footing concrete pour', 3, ['T-009'], 130000, { 'MAT-004': 140 }],
  ['T-011', 'FND', 'Plinth beams & column stubs', 8, ['T-010'], 385000, { 'MAT-002': 4, 'MAT-003': 5, 'MAT-004': 45, 'MAT-008': 80, 'MAT-009': 50 }],
  ['T-012', 'FND', 'Backfilling & compaction', 5, ['T-011'], 185000, { 'MAT-022': 600 }],
  ['T-013', 'FND', 'Underground drainage & sumps', 6, ['T-011'], 240000, { 'MAT-014': 40, 'MAT-001': 40 }],
  ['T-014', 'FND', 'Ground floor slab-on-grade', 5, ['T-012', 'T-013'], 210000, { 'MAT-004': 70, 'MAT-002': 3 }],
  ['T-015', 'STR', 'Ground floor columns', 6, ['T-014'], 265000, { 'MAT-003': 4, 'MAT-004': 25, 'MAT-009': 30, 'MAT-008': 40 }],
  ['T-016', 'STR', '1st floor beams & slab', 12, ['T-015'], 680000, { 'MAT-002': 6, 'MAT-003': 4, 'MAT-004': 85, 'MAT-009': 40, 'MAT-008': 120 }],
  ['T-017', 'STR', '1st floor columns', 6, ['T-016'], 255000, { 'MAT-003': 3.5, 'MAT-004': 22, 'MAT-008': 35 }],
  ['T-018', 'STR', '2nd floor beams & slab', 12, ['T-017'], 680000, { 'MAT-002': 6, 'MAT-003': 4, 'MAT-004': 85, 'MAT-009': 20, 'MAT-008': 120 }],
  ['T-019', 'STR', '2nd floor columns', 6, ['T-018'], 255000, { 'MAT-003': 3.5, 'MAT-004': 22, 'MAT-008': 35 }],
  ['T-020', 'STR', '3rd floor beams & slab', 12, ['T-019'], 680000, { 'MAT-002': 6, 'MAT-003': 4, 'MAT-004': 85, 'MAT-009': 20, 'MAT-008': 120 }],
  ['T-021', 'STR', '3rd floor columns', 6, ['T-020'], 255000, { 'MAT-003': 3.5, 'MAT-004': 22, 'MAT-008': 35 }],
  ['T-022', 'STR', 'Terrace slab & parapet', 12, ['T-021'], 640000, { 'MAT-002': 5, 'MAT-003': 3, 'MAT-004': 75, 'MAT-009': 20, 'MAT-008': 100 }],
  ['T-023', 'STR', 'Staircases & lift shaft walls', 18, ['T-016'], 530000, { 'MAT-002': 3, 'MAT-004': 30, 'MAT-009': 25, 'MAT-008': 50 }],
  ['T-024', 'ENV', 'AAC blockwork — ground & 1st floor', 15, ['T-016'], 485000, { 'MAT-007': 9000, 'MAT-001': 220, 'MAT-005': 30 }],
  ['T-025', 'ENV', 'AAC blockwork — 2nd & 3rd floors', 15, ['T-020', 'T-024'], 485000, { 'MAT-007': 9000, 'MAT-001': 220, 'MAT-005': 30 }],
  ['T-050', 'STR', 'RCC frame inspection & structural engineer sign-off', 3, ['T-022', 'T-023'], 100000, {}],
  ['T-026', 'ENV', 'Terrace waterproofing & brickbat coba', 7, ['T-050'], 200000, { 'MAT-010': 45, 'MAT-001': 30 }],
  ['T-027', 'ENV', 'Window & external door frames', 10, ['T-025'], 265000, { 'MAT-019': 48, 'MAT-001': 20 }],
  ['T-049', 'ENV', 'External scaffolding erection', 6, ['T-025'], 350000, {}],
  ['T-028', 'ENV', 'External sand-faced plaster', 18, ['T-049', 'T-026'], 750000, { 'MAT-001': 380, 'MAT-005': 55 }],
  ['T-029', 'MEP', 'Electrical conduit & first-fix wiring', 20, ['T-025'], 835000, { 'MAT-011': 900, 'MAT-012': 140 }],
  ['T-030', 'MEP', 'Plumbing & drainage first-fix', 18, ['T-025'], 725000, { 'MAT-013': 260, 'MAT-014': 90 }],
  ['T-031', 'MEP', 'AC copper piping & drain lines (split units)', 15, ['T-025'], 180000, {}],
  ['T-032', 'MEP', 'Fire fighting (sprinkler & wet riser) piping', 12, ['T-025'], 900000, { 'MAT-021': 180 }],
  ['T-033', 'MEP', 'Lift installation', 25, ['T-050'], 1890000, {}],
  ['T-051', 'MEP', 'MEP first-fix inspection (before plastering)', 2, ['T-029', 'T-030', 'T-031', 'T-032'], 65000, {}],
  ['T-034', 'FIN', 'Internal gypsum plaster', 20, ['T-051'], 790000, { 'MAT-017': 900 }],
  ['T-035', 'FIN', 'Floor screed & tiling', 20, ['T-034'], 860000, { 'MAT-015': 1100, 'MAT-001': 260, 'MAT-005': 40 }],
  ['T-036', 'FIN', 'Wall tiling (wet areas)', 12, ['T-034'], 395000, { 'MAT-016': 520, 'MAT-001': 60 }],
  ['T-037', 'FIN', 'Gypsum false ceiling', 10, ['T-034', 'T-032'], 460000, {}],
  ['T-038', 'FIN', 'Doors & window glazing installation', 10, ['T-027', 'T-034'], 330000, { 'MAT-020': 40 }],
  ['T-039', 'FIN', 'Internal painting (primer & finish coats)', 18, ['T-035', 'T-036', 'T-037'], 595000, { 'MAT-018': 140 }],
  ['T-040', 'FIN', 'Electrical second-fix (switches, fixtures, DBs)', 10, ['T-039'], 420000, {}],
  ['T-041', 'FIN', 'Sanitary fixtures & fittings', 8, ['T-036'], 350000, {}],
  ['T-042', 'EXT', 'External painting', 10, ['T-028'], 310000, { 'MAT-018': 60 }],
  ['T-043', 'EXT', 'Boundary wall & gates', 12, ['T-012'], 505000, { 'MAT-007': 2500, 'MAT-001': 80, 'MAT-005': 12, 'MAT-004': 12 }],
  ['T-044', 'EXT', 'Landscaping, internal road & paver blocks', 15, ['T-042', 'T-043'], 680000, { 'MAT-001': 40, 'MAT-005': 20, 'MAT-006': 25 }],
  ['T-045', 'EXT', 'Municipal water, drainage & electricity connections', 10, ['T-013'], 595000, { 'MAT-014': 20, 'MAT-013': 30 }],
  ['T-046', 'HND', 'MEP testing & commissioning', 10, ['T-040', 'T-041', 'T-033', 'T-032', 'T-045'], 395000, {}],
  ['T-047', 'HND', 'Snagging & final cleaning', 7, ['T-046', 'T-044', 'T-038'], 200000, {}],
  ['T-052', 'HND', 'Fire NOC final inspection & lift licence', 7, ['T-046'], 130000, {}],
  ['T-048', 'HND', 'Occupancy certificate (OC) & handover', 10, ['T-047', 'T-052'], 155000, {}],
];

// Weather sensitivity per task (see WEATHER_TYPES).
const TASK_WEATHER = {
  earthworks: ['T-006', 'T-007', 'T-012', 'T-013', 'T-044', 'T-045'],
  concrete: ['T-008', 'T-010', 'T-011', 'T-014', 'T-015', 'T-016', 'T-017', 'T-018', 'T-019', 'T-020', 'T-021', 'T-022', 'T-023', 'T-043'],
  roofing: ['T-026'],
  external: ['T-028', 'T-042', 'T-027'],
  lifting: ['T-009', 'T-033', 'T-049'],
};
const weatherOf = (no) => Object.keys(TASK_WEATHER).find((k) => TASK_WEATHER[k].includes(no)) || '';

// Days of overrun on tasks that have already happened (permits ran late, rain during excavation…).
const DELAYS = { 'T-002': 2, 'T-004': 5, 'T-007': 3, 'T-010': 1, 'T-016': 2 };
// The sample started this many calendar days ago — set in buildSampleDb so that there are
// 180 working days (Sundays and holidays excluded; the 2026 monsoon slowed outdoor work) before today.
let TODAY_OFFSET = 175;
const WORKED_DAYS = 180;
// Ready (prerequisites finished) but waiting for a crew to free up.
const NOT_YET_STARTED = new Set(['T-023']);

// code, name, category, contact, phone, email, address, rating, terms, GSTIN (fictional; blank = unregistered),
// catalog [sku, price per stock unit, lead days, (vendor unit, stock units per vendor unit)]
// Phone numbers start with 5, which no Indian mobile number does, so they can't reach anyone.
const BRASS = 2.832; // 1 brass = 100 cft = 2.832 cum
const AAC_PER_CUM = 41.667; // 600×200×200 mm blocks in one cum
const VENDORS = [
  ['V-001', 'Sahyadri Cement & Aggregates', 'Cement & aggregates', 'Sunil Jadhav', '+91 55555 00101', 'orders@sahyadri-cement.example', 'Gat No. 112, Chakan, Pune', 4.5, '30 days credit', '27AAKFS4821M1Z3', [['MAT-001', 340, 3], ['MAT-005', 2100, 2, 'brass', BRASS], ['MAT-006', 1570, 2, 'brass', BRASS]]],
  ['V-002', 'Deccan Steel Traders', 'Steel', 'Rajesh Agarwal', '+91 55555 00102', 'sales@deccansteel.example', 'Plot 8, Bhosari MIDC, Pune', 4.2, '45 days credit', '27AAGCD7310K1ZP', [['MAT-002', 58200, 7], ['MAT-003', 57500, 7], ['MAT-008', 80, 5]]],
  ['V-003', 'Pune Ready-Mix Concrete', 'Concrete', 'Meera Kulkarni', '+91 55555 00103', 'dispatch@pune-rmc.example', 'Batching plant, Wagholi, Pune', 4.6, '15 days credit', '27AAECP5562R1Z8', [['MAT-004', 5600, 2]]],
  ['V-004', 'Shivneri AAC Blocks', 'Masonry', 'Amol Pawar', '+91 55555 00104', 'hello@shivneri-aac.example', 'Talegaon MIDC, Pune', 3.8, 'Against delivery', '27ABJFS9034Q1Z1', [['MAT-007', 94, 10, 'cum', AAC_PER_CUM], ['MAT-001', 352, 4]]],
  ['V-005', 'Vidyut Electrical Wholesale', 'Electrical', 'Farhan Shaikh', '+91 55555 00105', 'trade@vidyut-electrical.example', 'Budhwar Peth, Pune', 4.4, '30 days credit', '27AAPFV2205H1ZK', [['MAT-011', 90, 7], ['MAT-012', 2420, 7]]],
  ['V-006', 'Jal Plumbing & Fire Supplies', 'Plumbing & fire', 'Kavita Deshpande', '+91 55555 00106', 'orders@jalplumbing.example', 'Hadapsar Industrial Estate, Pune', 4.1, '30 days credit', '27AADFJ6618C1Z4', [['MAT-013', 415, 6], ['MAT-014', 1130, 6], ['MAT-021', 1320, 12]]],
  ['V-007', 'Rangoli Tiles & Stone', 'Finishes', 'Harpreet Singh', '+91 55555 00107', 'projects@rangolitiles.example', 'Kondhwa, Pune', 4.3, '50% advance', '27AAMFR3390N1Z6', [['MAT-015', 860, 14], ['MAT-016', 610, 14]]],
  ['V-008', 'Rangrez Paints & Plaster', 'Finishes', 'Imran Qureshi', '+91 55555 00108', 'site@rangrez.example', 'Kharadi, Pune', 4.0, '30 days credit', '27AAQFR8127D1Z2', [['MAT-018', 4750, 5], ['MAT-017', 375, 5], ['MAT-010', 2800, 8]]],
  ['V-009', 'Kiran Doors & Windows', 'Doors & windows', 'Neha Joshi', '+91 55555 00109', 'contracts@kiran-dw.example', 'Pimpri, Pune', 4.7, '30% advance', '27AAHFK4476B1ZX', [['MAT-019', 18300, 28], ['MAT-020', 9400, 21]]],
  ['V-010', 'Mavli Timber & Shuttering', 'Formwork', 'Ganesh Shinde', '+91 55555 00110', 'yard@mavli-timber.example', 'Bhekrai Nagar, Pune', 3.9, '30 days credit', '', [['MAT-009', 1640, 4]]],
  ['V-011', 'Highway Fuels', 'Fuel', 'Dispatch desk', '+91 55555 00111', 'fleet@highwayfuels.example', 'Pune–Nagar Road, Wagholi', 4.0, 'Weekly', '27AABFH1093E1Z7', [['MAT-022', 91, 1]]],
  ['V-012', 'Konkan TMT Steel', 'Steel', 'Prakash Naik', '+91 55555 00112', 'quotes@konkan-tmt.example', 'GIDC Vapi, Gujarat', 4.6, '30 days credit', '24AACCK5571L1Z9', [['MAT-002', 59100, 4], ['MAT-003', 58400, 4]]],
];

// code, name, trade, crew, daily rate (₹), status
const WORKERS = [
  ['W-001', 'Ramesh Yadav', 'Foreman (mukadam)', 'RCC crew', 1300, 'active'],
  ['W-002', 'Sanjay Kumar', 'Carpenter (shuttering)', 'RCC crew', 950, 'active'],
  ['W-003', 'Mohan Lal', 'Carpenter (shuttering)', 'RCC crew', 950, 'active'],
  ['W-004', 'Abdul Rahim', 'Bar bender', 'RCC crew', 900, 'active'],
  ['W-005', 'Suresh Mandal', 'Bar bender', 'RCC crew', 900, 'active'],
  ['W-006', 'Bablu Paswan', 'Bar bender', 'RCC crew', 900, 'on_leave'],
  ['W-007', 'Raju Manjhi', 'Helper', 'RCC crew', 650, 'active'],
  ['W-008', 'Lakshmi Bai', 'Helper', 'RCC crew', 650, 'active'],
  ['W-009', 'Vishnu Gaikwad', 'Foreman (mukadam)', 'Masonry crew', 1250, 'active'],
  ['W-010', 'Dinesh Prajapati', 'Mason', 'Masonry crew', 1000, 'active'],
  ['W-011', 'Salim Ansari', 'Mason', 'Masonry crew', 1000, 'active'],
  ['W-012', 'Nikhil Rao', 'Mason', 'Masonry crew', 1000, 'active'],
  ['W-013', 'Sunita Devi', 'Helper', 'Masonry crew', 650, 'active'],
  ['W-014', 'Anil Patil', 'Electrician', 'MEP crew', 1100, 'active'],
  ['W-015', 'Tariq Aziz', 'Electrician', 'MEP crew', 1100, 'active'],
  ['W-016', 'Joseph D’Souza', 'Plumber', 'MEP crew', 1050, 'active'],
  ['W-017', 'Balwinder Singh', 'JCB / equipment operator', 'Plant & equipment', 1300, 'active'],
  ['W-018', 'Pooja Nair', 'Safety officer', 'Site staff', 1500, 'active'],
];

// Labour contractors (thekedars) supplying gangs by headcount. Phone numbers are fictional.
const CONTRACTORS = [
  { id: 'lc-001', no: 'LC-001', name: 'M. Thakur Labour Supply', contactName: 'Manoj Thakur', phone: '+91 55555 00201', trade: 'Masonry & plaster', status: 'active', rates: [{ category: 'Mason', rate: 1000 }, { category: 'Helper', rate: 650 }] },
  { id: 'lc-002', no: 'LC-002', name: 'Bhosale Shuttering Works', contactName: 'Kiran Bhosale', phone: '+91 55555 00202', trade: 'RCC shuttering & steel', status: 'active', rates: [{ category: 'Carpenter', rate: 950 }, { category: 'Bar bender', rate: 900 }, { category: 'Helper', rate: 650 }] },
];

// Site holidays for the sample (Maharashtra). Festival dates follow the lunar calendar: verify each year.
const SAMPLE_HOLIDAYS = [
  { date: '2026-08-15', name: 'Independence Day' },
  { date: '2026-09-14', name: 'Ganesh Chaturthi' },
  { date: '2026-10-02', name: 'Gandhi Jayanti' },
  { date: '2026-10-20', name: 'Dussehra' },
  { date: '2026-11-09', name: 'Diwali (Lakshmi Puja)' },
  { date: '2026-11-10', name: 'Diwali (Padwa)' },
  { date: '2026-11-11', name: 'Bhai Dooj' },
  { date: '2027-01-26', name: 'Republic Day' },
  { date: '2027-03-22', name: 'Holi' },
  { date: '2027-05-01', name: 'Maharashtra Day' },
];

// Slow periods: the site is open but output drops. Monsoon slows outdoor work; around Diwali–Chhath
// and Holi many migrant workers go home. Percentages are a planning assumption — tune them to your site.
const SAMPLE_SLOW = [
  { name: 'Monsoon 2026', from: '2026-06-10', to: '2026-09-30', output: 70, scope: 'outdoor' },
  { name: 'Diwali–Chhath', from: '2026-11-05', to: '2026-11-22', output: 60, scope: 'all' },
  { name: 'Holi', from: '2027-03-18', to: '2027-03-31', output: 75, scope: 'all' },
  { name: 'Monsoon 2027', from: '2027-06-10', to: '2027-09-30', output: 70, scope: 'outdoor' },
];

const USERS = [
  ['u-admin', 'Ananya Kulkarni', 'admin', 'Project administrator'],
  ['u-pm', 'Vikram Deshmukh', 'project_manager', 'Project manager'],
  ['u-ce1', 'Arjun Mehta', 'civil_engineer', 'Senior civil engineer'],
  ['u-ce2', 'Sneha Iyer', 'civil_engineer', 'Structural engineer'],
  ['u-arch', 'Kabir Malhotra', 'architect', 'Lead architect, Northline Studio'],
  ['u-plan', 'Priya Shah', 'planner', 'Planning engineer'],
  ['u-site', 'Mahesh Patil', 'site_supervisor', 'Site engineer'],
  ['u-labour', 'Rekha Sharma', 'labour_manager', 'Labour & HR manager'],
  ['u-store', 'Santosh More', 'storekeeper', 'Site storekeeper'],
  ['u-proc', 'Aisha Khan', 'procurement', 'Purchase officer'],
  ['u-client', 'Rahul Bhosale', 'viewer', "Society's representative"],
];

const iso = (start, offset) => fromDays(start + offset);
// Small deterministic PRNG so the sample data is the same on every reset.
function mulberry32(a) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const stamp = (dateIso, hh = '10:00') => `${dateIso}T${hh}:00.000Z`;

export function buildBlankDb(today, keep = {}) {
  return {
    version: 6,
    project: keep.project || {
      name: 'New building project',
      client: '',
      location: '',
      startDate: today,
      budget: 0,
      currency: 'INR',
      locale: '',
      weeklyOff: [0],
      holidays: [],
      slowPeriods: [],
      siteLat: null,
      siteLon: null,
      siteLabel: '',
      poApprovalLimit: 0,
      qc: { ...QC_DEFAULTS },
      indentApproval: true,
      startGates: { ...GATE_DEFAULTS },
    },
    phases: keep.phases || PHASES.map(([code, name], i) => ({ id: `ph-${code.toLowerCase()}`, code, name, order: i + 1 })),
    tasks: [],
    items: [],
    movements: [],
    dailyLogs: [],
    weather: null,
    vendors: [],
    purchaseOrders: [],
    workers: [],
    labourContractors: [],
    labourPayments: [],
    subcontracts: [],
    measurements: [],
    inspections: [],
    locations: [],
    templates: [],
    indents: [],
    raBills: [],
    workOrders: [],
    drawings: [],
    drawingComments: [],
    roles: keep.roles || DEFAULT_ROLES,
    users: keep.users || USERS.map(([id, name, roleId, title]) => ({ id, name, roleId, title, email: `${name.toLowerCase().replace(/[^a-z]+/g, '.')}@lakeview.example`, active: true })),
    activity: [],
    actions: [],
    notifications: [],
    counters: {},
  };
}

export function buildSampleDb(today) {
  for (TODAY_OFFSET = WORKED_DAYS; TODAY_OFFSET < WORKED_DAYS * 2; TODAY_OFFSET++) {
    const st = toDays(today) - TODAY_OFFSET;
    if (makeCalendar({ weeklyOff: [0], holidays: SAMPLE_HOLIDAYS }, st).workBetween(0, TODAY_OFFSET) >= WORKED_DAYS) break;
  }
  const start = toDays(today) - TODAY_OFFSET;
  const startDate = fromDays(start);
  const db = buildBlankDb(today);
  const phaseId = Object.fromEntries(db.phases.map((p) => [p.code, p.id]));
  const itemId = (sku) => `it-${sku.slice(4)}`;
  const taskId = (no) => `t-${no.slice(2)}`;
  const vendorId = (code) => `v-${code.slice(2)}`;
  const workerId = (code) => `w-${code.slice(2)}`;

  db.items = ITEMS.map(([sku, name, category, unit, unitCost, reorderLevel, , location]) => ({
    id: itemId(sku),
    no: sku,
    name,
    category,
    unit,
    unitCost,
    hsn: GST_BY_SKU[sku][0],
    gstRate: GST_BY_SKU[sku][1],
    wastagePct: WASTAGE[sku] ?? null,
    reorderLevel,
    onHand: 0,
    location,
  }));
  const itemBySku = Object.fromEntries(db.items.map((it) => [it.no, it]));

  // Tasks + simulated actual progress.
  // Actual history follows the same working calendar as the plan (Sundays + holidays off).
  const cal = makeCalendar({ weeklyOff: [0], holidays: SAMPLE_HOLIDAYS, slowPeriods: SAMPLE_SLOW }, start);
  const aEF = {};
  db.tasks = TASKS.map(([no, phase, name, duration, prereqs, budget, mats]) => {
    const prereqIds = prereqs.map(taskId);
    const es = duration > 0 ? cal.nextWorking(Math.max(0, ...prereqIds.map((p) => aEF[p]))) : Math.max(0, ...prereqIds.map((p) => aEF[p]));
    const ef = cal.endAfter(es, duration + (DELAYS[no] || 0), !!weatherOf(no));
    aEF[taskId(no)] = ef;
    const t = {
      id: taskId(no),
      no,
      name,
      phaseId: phaseId[phase],
      duration,
      prerequisites: prereqIds,
      status: 'not_started',
      progress: 0,
      budget,
      materials: Object.entries(mats).map(([sku, qty]) => ({ itemId: itemId(sku), qty })),
      materialsIssued: false,
      weather: weatherOf(no),
      actualStart: null,
      actualEnd: null,
      notes: '',
    };
    if (NOT_YET_STARTED.has(no)) {
      // Prerequisites are done but the crew hasn't started — shows up as "Ready to start".
      aEF[taskId(no)] = cal.endAfter(TODAY_OFFSET, duration, !!weatherOf(no));
    } else if (ef <= TODAY_OFFSET) {
      Object.assign(t, { status: 'done', progress: 100, materialsIssued: true, actualStart: iso(start, es), actualEnd: iso(start, Math.max(es, ef - 1)) });
    } else if (es <= TODAY_OFFSET) {
      const pct = Math.min(95, Math.round((cal.workIn(es, TODAY_OFFSET, !!weatherOf(no)) / duration) * 20) * 5);
      Object.assign(t, { status: 'in_progress', progress: pct, materialsIssued: true, actualStart: iso(start, es) });
    }
    return t;
  });
  const T = Object.fromEntries(db.tasks.map((t) => [t.no, t]));
  // Locations: the block's floors, with the floor-by-floor frame tasks placed on them.
  db.locations = ['Ground floor', '1st floor', '2nd floor', '3rd floor', 'Terrace'].map((name, i) => ({ id: `loc-${i + 1}`, block: 'Block A', name, order: i + 1 }));
  for (const t of db.tasks) Object.assign(t, { locationId: null, lag: 0, templateId: null, activity: '' });
  const place = { 'T-014': [1, 'Slab-on-grade'], 'T-015': [1, 'Columns'], 'T-016': [2, 'Beams & slab'], 'T-017': [2, 'Columns'], 'T-018': [3, 'Beams & slab'], 'T-019': [3, 'Columns'], 'T-020': [4, 'Beams & slab'], 'T-021': [4, 'Columns'], 'T-022': [5, 'Beams & slab'] };
  for (const [no, [loc, activity]] of Object.entries(place)) Object.assign(T[no], { locationId: `loc-${loc}`, activity });
  // Activity templates, ready to apply to more floors or another block.
  db.templates = [
    { id: 'tpl-01', no: 'TPL-01', name: 'Typical floor — RCC frame', notes: 'Beams & slab wait for the columns of the floor below; columns start once the slab has cured 7 days.', steps: [
      { name: 'Beams & slab', phaseId: phaseId.STR, duration: 12, lag: 0, after: [], afterPrev: [2], qcRequired: true, weather: weatherOf('T-016') },
      { name: 'Columns', phaseId: phaseId.STR, duration: 6, lag: 7, after: [1], afterPrev: [], qcRequired: true, weather: weatherOf('T-017') },
    ] },
    { id: 'tpl-02', no: 'TPL-02', name: 'Typical flat — finishes', notes: 'Apply after the MEP first-fix inspection; floors can run side by side.', steps: [
      { name: 'Internal plaster', phaseId: phaseId.FIN, duration: 5, lag: 0, after: [], afterPrev: [], qcRequired: true, weather: '' },
      { name: 'Floor screed & tiling', phaseId: phaseId.FIN, duration: 4, lag: 2, after: [1], afterPrev: [], qcRequired: true, weather: '' },
      { name: 'Wall tiling (wet areas)', phaseId: phaseId.FIN, duration: 3, lag: 0, after: [1], afterPrev: [], qcRequired: true, weather: '' },
      { name: 'Painting', phaseId: phaseId.FIN, duration: 4, lag: 0, after: [2, 3], afterPrev: [], qcRequired: true, weather: '' },
    ] },
  ];
  T['T-004'].notes = 'Commencement certificate issued five days late; fire NOC took an extra review cycle.';
  T['T-007'].notes = 'Three days lost to monsoon rain; dewatering pump hired.';
  T['T-018'].notes = 'Shuttering reused from 1st floor. Slab pour booked with Pune Ready-Mix.';
  T['T-024'].notes = 'AAC block deliveries arriving in batches — check stock before each wall run.';

  // Vendors.
  db.vendors = VENDORS.map(([no, name, category, contactName, phone, email, address, rating, paymentTerms, gstin, catalog]) => ({
    id: vendorId(no),
    no,
    name,
    category,
    contactName,
    phone,
    email,
    address,
    rating,
    paymentTerms,
    gstin,
    catalog: catalog.map(([sku, price, leadTimeDays, packUnit, packSize]) =>
      packUnit
        ? ((packPrice) => ({ itemId: itemId(sku), price: Math.round((packPrice / packSize) * 100) / 100, leadTimeDays, packUnit, packSize, packPrice }))(Math.round((price * packSize) / 10) * 10)
        : { itemId: itemId(sku), price, leadTimeDays },
    ),
  }));

  // Purchase orders (dates as offsets from project start).
  const po = (n, vendor, orderOff, expectOff, status, lines, extra = {}) => ({
    id: `po-${String(n).padStart(4, '0')}`,
    no: `PO-${String(n).padStart(4, '0')}`,
    vendorId: vendorId(vendor),
    orderDate: iso(start, orderOff),
    expectedDate: iso(start, expectOff),
    receivedDate: null,
    status,
    taskId: extra.task ? taskId(extra.task) : null,
    notes: extra.notes || '',
    lines: lines.map(([sku, qty, unitPrice, receivedQty = 0]) => ({ itemId: itemId(sku), qty, unitPrice, gstRate: GST_BY_SKU[sku][1], receivedQty })),
    createdBy: extra.by || 'u-proc',
  });
  db.purchaseOrders = [
    po(1, 'V-001', 80, 83, 'received', [['MAT-001', 400, 340, 400], ['MAT-005', 40, 2100, 40], ['MAT-006', 60, 1570, 60]], { task: 'T-008' }),
    po(2, 'V-002', 82, 89, 'received', [['MAT-002', 18, 58200, 18], ['MAT-003', 14, 57500, 14], ['MAT-008', 400, 80, 400]], { task: 'T-009' }),
    po(3, 'V-003', 120, 146, 'partially_received', [['MAT-004', 180, 5600, 120]], { task: 'T-016', notes: 'Call-off order: deliveries scheduled per pour.' }),
    po(4, 'V-004', 125, 140, 'partially_received', [['MAT-007', 12000, 94, 6000]], { task: 'T-024', notes: 'Second lot of 6,000 AAC blocks delayed at the plant.' }),
    po(5, 'V-002', 146, TODAY_OFFSET + 3, 'ordered', [['MAT-002', 10, 58200], ['MAT-003', 8, 57500]], { task: 'T-020' }),
    po(6, 'V-005', 148, TODAY_OFFSET + 12, 'ordered', [['MAT-011', 600, 90], ['MAT-012', 120, 2420]], { task: 'T-029' }),
    po(7, 'V-006', TODAY_OFFSET, TODAY_OFFSET + 6, 'draft', [['MAT-013', 220, 415], ['MAT-014', 60, 1130]], { task: 'T-030', by: 'u-pm' }),
    po(8, 'V-001', 149, TODAY_OFFSET + 2, 'ordered', [['MAT-001', 600, 340]], { task: 'T-025' }),
  ];
  db.purchaseOrders.forEach((p) => {
    if (p.status === 'received') p.receivedDate = addDays(p.expectedDate, 0);
  });
  // Goods received notes for what has arrived (fictional challans and vehicle numbers).
  const VEHICLES = ['MH12QW4821', 'MH14GT0937', 'MH12RN5512', 'MH42B7716'];
  let grnN = 0;
  for (const p of db.purchaseOrders) {
    const got = p.lines.filter((l) => l.receivedQty > 0);
    if (!got.length) continue;
    const date = p.status === 'received' ? p.receivedDate : addDays(p.orderDate, 5);
    grnN++;
    p.receipts = [{
      id: `grn-${grnN}`,
      no: `GRN-${String(grnN).padStart(4, '0')}`,
      date,
      challanNo: `${p.vendorId.slice(2).toUpperCase()}/${String(1400 + grnN * 37)}`,
      challanDate: date,
      vehicleNo: VEHICLES[grnN % VEHICLES.length],
      ewayBill: '',
      note: grnN === 4 ? 'First lot of AAC blocks; 120 broken blocks rejected.' : '',
      receivedBy: 'u-store',
      lines: got.map((l) => ({ itemId: l.itemId, qty: l.receivedQty })),
      rejected: grnN === 4 ? [{ itemId: got[0].itemId, qty: 120, reason: 'Broken in unloading' }] : [],
    }];
  }

  // Site diary: one log per working day (Mon–Sat) since mobilisation, with observed weather,
  // who was on site (hours against the task they worked on) and materials used.
  const rand = mulberry32(20261117);
  const off = (isoDate) => toDays(isoDate) - start;
  const phaseCode = Object.fromEntries(db.phases.map((p) => [p.id, p.code]));
  const crewWork = {
    'RCC crew': (t) => ['FND', 'STR'].includes(phaseCode[t.phaseId]) && t.no !== 'T-013',
    'Masonry crew': (t) => ['T-024', 'T-025', 'T-043'].includes(t.no),
    'MEP crew': (t) => ['T-013', 'T-045'].includes(t.no),
    'Plant & equipment': (t) => phaseCode[t.phaseId] === 'SITE' || ['T-010', 'T-012', 'T-016', 'T-018', 'T-043'].includes(t.no),
    'Site staff': () => false,
  };
  const climate = [30, 32, 35, 37, 37, 32, 28, 28, 30, 31, 30, 29]; // Pune: typical daily high °C by month
  const rainChance = [0.02, 0.02, 0.03, 0.05, 0.1, 0.55, 0.75, 0.7, 0.5, 0.2, 0.06, 0.03]; // monsoon June–September
  const t07 = off(T['T-007'].actualStart);
  const wetDays = new Set([t07 + 2, t07 + 5, t07 + 6]);
  const logs = [];
  const logByDate = {};
  for (let d = off(T['T-005'].actualStart); d < TODAY_OFFSET; d++) {
    const date = iso(start, d);
    const dt = new Date(`${date}T00:00:00Z`);
    if (!cal.isWorking(d)) continue; // Sundays and holidays off
    const hi = climate[dt.getUTCMonth()] + Math.round((rand() - 0.5) * 8);
    let rainMm = rand() < rainChance[dt.getUTCMonth()] ? Math.round(rand() * 300) / 10 : 0;
    if (wetDays.has(d)) rainMm = 22 + Math.round(rand() * 100) / 10;
    const condition = rainMm > 10 ? 'heavy_rain' : rainMm > 1 ? 'rain' : hi >= 36 ? 'heat' : rand() < 0.4 ? 'cloudy' : 'clear';
    const weather = { condition, tempMax: hi, tempMin: hi - 9 - Math.round(rand() * 4), rainMm, windKmh: 8 + Math.round(rand() * 30) };
    const hoursLost = condition === 'heavy_rain' ? 4 : condition === 'rain' ? 1 : 0;
    const active = db.tasks.filter((t) => t.actualStart && off(t.actualStart) <= d && (!t.actualEnd || off(t.actualEnd) >= d));
    const attendance = [];
    for (const [no, , , crew, , status] of WORKERS) {
      if (status === 'on_leave' && d > TODAY_OFFSET - 20) continue;
      const tasks = active.filter(crewWork[crew]);
      if (crew !== 'Site staff' && !tasks.length) continue;
      if (rand() < 0.04) continue; // absent
      attendance.push({ workerId: workerId(no), hours: crew === 'Site staff' ? 8 : 8 - hoursLost, taskId: tasks.length ? tasks[Math.floor(rand() * tasks.length)].id : null });
    }
    // Contractor gangs: shuttering/steel on RCC work, masonry gang on blockwork.
    const headcount = [];
    const jitter = (n) => Math.max(1, n + Math.round((rand() - 0.5) * 3));
    const rcc = active.filter(crewWork['RCC crew']);
    if (rcc.length) {
      const t = rcc[0];
      headcount.push({ contractorId: 'lc-002', category: 'Carpenter', count: jitter(4), rate: 950, taskId: t.id }, { contractorId: 'lc-002', category: 'Bar bender', count: jitter(3), rate: 900, taskId: t.id }, { contractorId: 'lc-002', category: 'Helper', count: jitter(5), rate: 650, taskId: t.id });
    }
    const mas = active.filter(crewWork['Masonry crew']);
    if (mas.length) headcount.push({ contractorId: 'lc-001', category: 'Mason', count: jitter(6), rate: 1000, taskId: mas[0].id }, { contractorId: 'lc-001', category: 'Helper', count: jitter(8), rate: 650, taskId: mas[0].id });
    if (condition === 'heavy_rain') for (const h of headcount) h.count = Math.max(1, Math.round(h.count / 2));
    const working = active.filter((t) => t.duration > 0);
    const log = {
      id: `dl-${date}`,
      date,
      authorId: 'u-site',
      weather,
      hoursLost,
      notes: [
        working.length ? `Work on ${working.map((t) => `${t.no} ${t.name}`).join('; ')}.` : 'Site set-up and housekeeping.',
        condition === 'heavy_rain' ? `Heavy rain (${rainMm} mm) — external work stopped for ${hoursLost} h, pumps running.` : condition === 'rain' ? 'Showers in the afternoon; short stoppage.' : '',
      ].filter(Boolean).join(' '),
      attendance,
      headcount,
      materials: [],
      createdAt: stamp(date, '17:30'),
    };
    logs.push(log);
    logByDate[date] = log;
  }

  // Stock movements: receipts from POs, issues to started tasks, then an opening balance
  // (or a count adjustment) so on-hand quantities land on realistic targets.
  const movements = [];
  let mv = 0;
  const addMove = (it, date, qty, type, note, ref = null, userId = 'u-site') => {
    movements.push({ id: `mv-${++mv}`, itemId: it, date, qty, type, note, ref, userId });
  };
  for (const p of db.purchaseOrders) {
    for (const l of p.lines) {
      if (l.receivedQty > 0) addMove(l.itemId, p.status === 'received' ? p.receivedDate : addDays(p.orderDate, 5), l.receivedQty, 'receipt', `Received against ${p.no}`, { type: 'purchaseOrders', id: p.id }, 'u-proc');
    }
  }
  for (const t of db.tasks) {
    if (!t.materialsIssued) continue;
    const log = logByDate[t.actualStart];
    for (const m of t.materials) {
      // Finished work used a little more than planned (see OVERUSE); running work was issued as planned.
      const sku = db.items.find((i) => i.id === m.itemId)?.no;
      const used = t.status === 'done' ? Math.round(m.qty * (OVERUSE[sku] || 1) * 100) / 100 : m.qty;
      if (log) {
        log.materials.push({ itemId: m.itemId, qty: used, taskId: t.id });
        addMove(m.itemId, t.actualStart, -used, 'issue', `Used on ${t.no} ${t.name} (site diary ${t.actualStart})`, { type: 'dailyLogs', id: log.id });
      } else {
        addMove(m.itemId, t.actualStart, -used, 'issue', `Issued to ${t.no} ${t.name}`, { type: 'tasks', id: t.id });
      }
    }
  }
  db.dailyLogs = logs.reverse(); // newest first
  for (const [sku, , , , , , target] of ITEMS) {
    const it = itemBySku[sku];
    const net = movements.filter((m) => m.itemId === it.id).reduce((a, m) => a + m.qty, 0);
    const diff = Math.round((target - net) * 100) / 100;
    if (diff > 0) addMove(it.id, startDate, diff, 'opening', 'Opening balance (earlier deliveries)', null, 'u-admin');
    else if (diff < 0) addMove(it.id, iso(start, TODAY_OFFSET - 4), diff, 'adjustment', 'Stock count adjustment (wastage / breakage)', null, 'u-site');
    it.onHand = target;
  }
  movements.sort((a, b) => a.date.localeCompare(b.date));
  db.movements = movements;

  // Workforce.
  db.workers = WORKERS.map(([no, name, trade, crew, dailyRate, status], i) => ({
    id: workerId(no),
    no,
    name,
    trade,
    crew,
    dailyRate,
    status,
    phone: `+91 55555 01${String(20 + i).padStart(3, '0')}`,
  }));

  // Work orders.
  const t18 = T['T-018'];
  const t24 = T['T-024'];
  const t18s = toDays(t18.actualStart) - start;
  const t24s = toDays(t24.actualStart) - start;
  const wo = (n, task, title, assignees, s, e, status, priority, instructions) => ({
    id: `wo-${String(n).padStart(3, '0')}`,
    no: `WO-${String(n).padStart(3, '0')}`,
    taskId: taskId(task),
    title,
    assigneeIds: assignees.map(workerId),
    startDate: iso(start, s),
    dueDate: iso(start, e),
    status,
    priority,
    instructions,
    completedAt: status === 'completed' ? iso(start, e) : null,
    createdBy: 'u-ce1',
  });
  const t16 = T['T-016'];
  const t16s = toDays(t16.actualStart) - start;
  const t17s = toDays(T['T-017'].actualStart) - start;
  const t43s = toDays(T['T-043'].actualStart) - start;
  const t45s = toDays(T['T-045'].actualStart) - start;
  db.workOrders = [
    wo(1, 'T-016', '1st floor slab: shuttering, reinforcement and pour', ['W-001', 'W-002', 'W-003', 'W-004', 'W-005', 'W-007'], t16s, t16s + 13, 'completed', 'high', 'Pour in one continuous operation. Cube samples per IS 456; test at 7 and 28 days.'),
    wo(2, 'T-017', '1st floor columns', ['W-001', 'W-004', 'W-005', 'W-002'], t17s, t17s + 5, 'completed', 'normal', 'Check verticality of every column before pour.'),
    wo(3, 'T-018', '2nd floor slab: shuttering & reinforcement', ['W-001', 'W-002', 'W-003', 'W-004', 'W-005', 'W-008'], t18s, t18s + 7, 'in_progress', 'high', 'Reuse 1st floor plywood where undamaged. Engineer to check reinforcement before pour.'),
    wo(4, 'T-018', '2nd floor slab pour & curing', ['W-001', 'W-007', 'W-008', 'W-017'], t18s + 8, t18s + 11, 'open', 'high', 'Book pump and 85 cum M25 with Pune Ready-Mix 48 h ahead. Pond-cure for at least 7 days.'),
    wo(5, 'T-024', 'AAC blockwork ground & 1st floor', ['W-009', 'W-010', 'W-011', 'W-012', 'W-013'], t24s, t24s + 15, 'in_progress', 'normal', 'Follow A-101 rev B — entrance opening widened to 1.6 m.'),
    wo(6, 'T-043', 'Boundary wall & gates', ['W-010', 'W-011', 'W-013'], t43s, t43s + 11, 'completed', 'low', 'Leave openings for vehicle and pedestrian gates per A-001.'),
    wo(7, 'T-019', '2nd floor columns', ['W-001', 'W-004', 'W-005', 'W-002'], TODAY_OFFSET + 10, TODAY_OFFSET + 16, 'open', 'normal', 'Start once the 2nd floor slab has gained 70% strength.'),
    wo(8, 'T-023', 'Staircase flights & lift shaft walls', ['W-002', 'W-003', 'W-007', 'W-008'], TODAY_OFFSET + 1, TODAY_OFFSET + 18, 'open', 'normal', 'Lift shaft tolerances ±10 mm — coordinate with lift vendor drawing. Start as soon as the formwork carpenters are free.'),
    wo(9, 'T-045', 'Utility connections', ['W-016', 'W-017'], t45s, t45s + 9, 'completed', 'normal', 'Municipal inspection booked on completion.'),
  ];

  // Drawings.
  db.project = {
    name: 'Lakeview Residency — G+3 residential building',
    client: 'Lakeview Co-operative Housing Society',
    location: 'Plot 14, Baner, Pune',
    startDate,
    budget: 0,
    currency: 'INR',
    locale: '',
    gstState: '27', // Maharashtra
    gstInCost: true,
    // Working calendar: Sundays off plus site holidays. Festival dates move every year — check them.
    weeklyOff: [0],
    holidays: SAMPLE_HOLIDAYS,
    slowPeriods: SAMPLE_SLOW,
    // Sample site location for the live weather forecast — change it under Admin → Project settings.
    siteLat: 18.5204,
    siteLon: 73.8567,
    siteLabel: 'Pune, Maharashtra, India',
    qc: { ...QC_DEFAULTS },
    indentApproval: true,
    startGates: { ...GATE_DEFAULTS },
  };
  const { drawings, files } = buildSampleDrawings(db.project, {
    early: iso(start, 28),
    recent: iso(start, 132),
    latest: iso(start, TODAY_OFFSET - 3),
  });
  const drawingTasks = {
    'A-001': ['T-001', 'T-043', 'T-044', 'T-045'],
    'A-101': ['T-014', 'T-015', 'T-024'],
    'A-102': ['T-016', 'T-018', 'T-020', 'T-025', 'T-029', 'T-030'],
    'A-201': ['T-027', 'T-028', 'T-042'],
    'A-301': ['T-022', 'T-023', 'T-026'],
    'S-101': ['T-009', 'T-010', 'T-011'],
  };
  db.drawings = drawings.map((d) => ({
    id: `dw-${d.key.toLowerCase()}`,
    no: d.key,
    title: d.title,
    discipline: d.discipline,
    level: d.level,
    description: '',
    taskIds: (drawingTasks[d.key] || []).map(taskId),
    revisions: d.revisions.map((r) => ({
      ...r,
      uploadedBy: d.discipline === 'Structural' ? 'u-ce2' : 'u-arch',
      reviewedBy: r.status === 'approved' || r.status === 'superseded' ? 'u-ce1' : null,
      reviewedAt: r.status === 'approved' || r.status === 'superseded' ? addDays(r.uploadedAt.slice(0, 10), 2) + 'T14:00:00.000Z' : null,
      reviewNote: r.status === 'approved' ? 'Checked against structural grid and setting-out. OK for construction.' : '',
    })),
  }));
  // Start gates: tasks with drawings linked need them approved; materials must be on site; the lift
  // and fire-fighting work need a work order with the specialist subcontractor first.
  {
    const linked = new Set(db.drawings.flatMap((d) => d.taskIds));
    for (const t of db.tasks) t.gates = { drawing: linked.has(t.id), materials: true, workOrder: ['T-032', 'T-033'].includes(t.no) };
  }
  const dc = (n, drawing, rev, x, y, text, author, offset, status = 'open') => ({
    id: `dc-${n}`,
    drawingId: `dw-${drawing.toLowerCase()}`,
    rev,
    x,
    y,
    text,
    authorId: author,
    at: stamp(iso(start, offset), '11:20'),
    status,
  });
  db.drawingComments = [
    dc(1, 'A-101', 'B', 0.476, 0.792, 'New 1.6 m double door: confirm the lintel over the opening — column D3/D4 offset leaves only 120 mm bearing on the east side.', 'u-ce1', 134),
    dc(2, 'A-101', 'B', 0.47, 0.86, 'Ramp gradient 1:12 OK. Need a landing at the top per accessibility code — please add on next revision.', 'u-ce2', 135),
    dc(3, 'A-101', 'A', 0.5, 0.38, 'Stair headroom checked against S-101 — OK.', 'u-ce1', 31, 'resolved'),
    dc(4, 'A-201', 'A', 0.27, 0.42, 'Balcony door head at 2.10 m clashes with the 450 mm deep beam on grid D. Lower head to 2.05 m or upturn the beam?', 'u-ce1', TODAY_OFFSET - 2),
    dc(5, 'A-301', 'A', 0.33, 0.66, 'Footing founding level −2.20 FGL matches S-101. Show PCC layer under footings.', 'u-ce2', TODAY_OFFSET - 1),
    dc(6, 'A-102', 'A', 0.31, 0.79, 'Balcony cantilever 1.5 m — slab thickness to be confirmed by structural before L2 pour.', 'u-ce2', 120, 'resolved'),
  ];

  // Budget: labour/subcontract + materials, plus 8% contingency.
  const unitCost = Object.fromEntries(db.items.map((i) => [i.id, i.unitCost]));
  const estimate = db.tasks.reduce((sum, t) => sum + t.budget + t.materials.reduce((a, m) => a + m.qty * unitCost[m.itemId], 0), 0);
  db.project.budget = Math.round((estimate * 1.08) / 100000) * 100000; // to the nearest lakh

  // Activity feed.
  const act = (n, offset, hh, userId, text, ref) => ({ id: `ac-${n}`, at: stamp(iso(start, offset), hh), userId, text, ref });
  db.activity = [
    act(1, TODAY_OFFSET - 4, '08:10', 'u-site', 'recorded a stock count adjustment for cement and blocks', null),
    act(2, TODAY_OFFSET - 3, '09:30', 'u-arch', 'uploaded A-201 rev A “South elevation” for review', { type: 'drawings', id: 'dw-a-201' }),
    act(3, TODAY_OFFSET - 3, '09:34', 'u-arch', 'uploaded A-301 rev A “Section A–A” for review', { type: 'drawings', id: 'dw-a-301' }),
    act(4, TODAY_OFFSET - 2, '11:20', 'u-ce1', 'commented on A-201 rev A', { type: 'drawings', id: 'dw-a-201' }),
    act(5, TODAY_OFFSET - 1, '11:20', 'u-ce2', 'commented on A-301 rev A', { type: 'drawings', id: 'dw-a-301' }),
    act(6, TODAY_OFFSET - 1, '15:05', 'u-proc', 'placed PO-0008 with Sahyadri Cement & Aggregates', { type: 'purchaseOrders', id: 'po-0008' }),
    act(7, TODAY_OFFSET, '08:45', 'u-pm', 'drafted PO-0007 for plumbing first-fix materials', { type: 'purchaseOrders', id: 'po-0007' }),
    act(8, TODAY_OFFSET, '09:15', 'u-ce1', `updated ${t18.no} progress to ${t18.progress}%`, { type: 'tasks', id: t18.id }),
  ].reverse();

  db.labourContractors = CONTRACTORS.map((c) => ({ ...c, rates: c.rates.map((r) => ({ ...r })) }));

  // Kharchi: an advance every Wednesday, settled every Saturday, except the last
  // two weeks, which are left open so the ledger shows money due.
  const pays = [];
  let lp = 0;
  const lpNo = () => `LP-${String(++lp).padStart(4, '0')}`;
  const lastSettle = addDays(today, -14);
  for (const c of db.labourContractors) {
    for (let day = start; fromDays(day) <= today; day++) {
      const date = fromDays(day);
      const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
      if (dow === 3) {
        // Kharchi is a part of what's been earned so far this week (about 40%).
        const pos = ledgerPosition(db.dailyLogs, pays, c.id, date);
        const amount = Math.round(((pos.earned - pos.advanceTotal) * 0.4) / 100) * 100;
        if (amount >= 500) pays.push({ id: `lp-${c.id}-${date}`, no: '', contractorId: c.id, type: 'advance', date, amount, method: rand() < 0.6 ? 'cash' : 'upi', reference: '', note: 'Weekly kharchi', settlementId: null, createdBy: 'u-labour' });
      }
      if (dow === 6 && date <= lastSettle) {
        const pos = ledgerPosition(db.dailyLogs, pays, c.id, date);
        if (!pos.earned && !pos.advanceTotal) continue;
        const firstLog = db.dailyLogs.filter((l) => l.headcount.some((h) => h.contractorId === c.id)).reduce((a, l) => (!a || l.date < a ? l.date : a), '');
        const st = { id: `lp-${c.id}-s-${date}`, no: '', contractorId: c.id, type: 'settlement', date, periodFrom: pos.from || firstLog, periodTo: date, earned: pos.earned, mandays: pos.mandays, advancesDeducted: pos.advanceTotal, amount: Math.max(0, pos.net), method: 'bank', reference: `UTR${String(Math.floor(rand() * 1e9)).padStart(9, '0')}`, note: '', createdBy: 'u-labour' };
        pays.push(st);
        for (const a of pos.advances) a.settlementId = st.id;
      }
    }
  }
  pays.sort((a, b) => a.date.localeCompare(b.date) || a.contractorId.localeCompare(b.contractorId));
  for (const p of pays) p.no = lpNo();
  db.labourPayments = pays;
  // Subcontract: masonry by a piece-rate subcontractor, measured in the book and billed in RA bills.
  const sc = {
    id: 'sc-001', no: 'SC-001', name: 'Prajapati Masonry Works', scope: 'Boundary wall and AAC blockwork, labour only', contactName: 'Dinesh Prajapati', phone: '+91 55555 00301',
    pan: 'AQZPP4821K', entityType: 'individual', gstin: '', gstPct: 0, retentionPct: 5, advance: 50000, advanceRecoveryPct: 10, status: 'active',
    boq: [
      { code: '1', description: 'Boundary wall in fly-ash bricks, 230 mm, incl. pointing', unit: 'cum', rate: 1450, qty: 45 },
      { code: '2', description: 'AAC blockwork 200 mm, external walls', unit: 'cum', rate: 1150, qty: 220 },
      { code: '3', description: 'AAC blockwork 100 mm, internal partitions', unit: 'sqm', rate: 185, qty: 900 },
    ],
  };
  const mb = [];
  const addMb = (code, date, location, nos, length, breadth, depth, deduct = false) => {
    const line = { nos, length, breadth, depth, deduct };
    mb.push({ id: `mb-${mb.length + 1}`, subcontractId: sc.id, boqCode: code, date, location, ...line, qty: mbQty(line), note: '', measuredBy: 'u-ce1', raBillId: null });
  };
  const wallStart = T['T-043'].actualStart;
  if (wallStart) {
    addMb('1', addDays(wallStart, 4), 'Boundary wall, north side', 1, 42, 0.23, 1.8);
    addMb('1', addDays(wallStart, 8), 'Boundary wall, east & west sides', 2, 28, 0.23, 1.8);
    addMb('1', addDays(wallStart, 8), 'Gate openings', 2, 4.5, 0.23, 1.8, true);
  }
  const blockStart = T['T-024'].actualStart;
  if (blockStart) {
    addMb('2', addDays(blockStart, 6), 'Ground floor external walls, grid A–D', 1, 58, 0.2, 2.9);
    addMb('2', addDays(blockStart, 6), 'Ground floor window openings', 12, 1.5, 0.2, 1.35, true);
    addMb('2', addDays(blockStart, 14), '1st floor external walls, grid A–B', 1, 31, 0.2, 2.9);
    addMb('3', addDays(blockStart, 16), 'Ground floor flat partitions', 1, 96, '', 2.9);
    addMb('3', addDays(blockStart, 16), 'Ground floor door openings', 10, 0.9, '', 2.1, true);
  }
  db.subcontracts = [sc];
  db.measurements = mb;
  db.raBills = [];
  const certify = (upTo, n, status) => {
    const calc = prepareBill(sc, db.measurements, db.raBills, db.project, upTo);
    if (!calc.measurementIds.length) return;
    const bill = { id: `ra-${n}`, no: `${sc.no}/RA-${String(n).padStart(2, '0')}`, seq: n, subcontractId: sc.id, date: addDays(upTo, 2), ...calc, status, certifiedBy: 'u-pm', paidDate: status === 'paid' ? addDays(upTo, 9) : null, paidRef: status === 'paid' ? 'UTR551203948' : '', note: '' };
    db.raBills.push(bill);
    for (const id of calc.measurementIds) db.measurements.find((m) => m.id === id).raBillId = bill.id;
  };
  if (wallStart) certify(addDays(wallStart, 10), 1, 'paid');
  if (blockStart) certify(addDays(blockStart, 10), 2, 'certified');

  // Who is responsible: the engineer who owns each task (by phase) and the supervisor of each work order.
  // Two upcoming tasks are left without an owner so My work → Team shows work waiting to be assigned.
  const OWNER_BY_PHASE = { PRE: 'u-pm', SITE: 'u-site', FND: 'u-ce2', STR: 'u-ce2', ENV: 'u-ce1', MEP: 'u-site', FIN: 'u-ce1', EXT: 'u-site', HND: 'u-pm' };
  for (const t of db.tasks) t.ownerId = OWNER_BY_PHASE[phaseCode[t.phaseId]] || null;
  for (const no of ['T-023', 'T-031']) if (T[no]) T[no].ownerId = null;
  const SUPERVISOR = { 'wo-001': 'u-ce2', 'wo-002': 'u-ce2', 'wo-003': 'u-ce2', 'wo-004': 'u-site', 'wo-005': 'u-site', 'wo-006': 'u-site', 'wo-007': 'u-ce2', 'wo-008': 'u-site', 'wo-009': 'u-site' };
  for (const w of db.workOrders) w.supervisorId = SUPERVISOR[w.id] || null;

  // Purchase orders above ₹1 lakh (incl. GST) need a manager's approval before they're placed.
  db.project.poApprovalLimit = 100000;
  const todayIso = iso(start, TODAY_OFFSET);
  const pending = po(9, 'V-004', TODAY_OFFSET, TODAY_OFFSET + 10, 'pending_approval', [['MAT-007', 8000, 94]], { task: 'T-025', notes: 'Third lot of AAC blocks for the 2nd and 3rd floors. Same rate as PO-0004.' });
  pending.approvals = [{ at: stamp(todayIso, '07:40'), by: 'u-proc', action: 'submitted', note: 'Plant has confirmed dispatch within 10 days of order.' }];
  db.purchaseOrders.push(pending);

  // Action items: instructions a manager hands to a team member, with a due date, followed up in My work.
  const ai = (n, title, assigneeId, createdBy, dueOff, priority, ref, extra = {}) => ({
    id: `ai-${String(n).padStart(3, '0')}`,
    no: `AI-${String(n).padStart(3, '0')}`,
    title,
    details: extra.details || '',
    assigneeId,
    dueDate: iso(start, TODAY_OFFSET + dueOff),
    priority,
    ref,
    status: extra.doneOff != null ? 'done' : 'open',
    createdBy,
    createdAt: stamp(iso(start, TODAY_OFFSET + (extra.createdOff ?? -3)), '09:00'),
    doneAt: extra.doneOff != null ? stamp(iso(start, TODAY_OFFSET + extra.doneOff), '17:30') : null,
    doneBy: extra.doneOff != null ? assigneeId : null,
    doneNote: extra.doneNote || '',
    remindedAt: null,
  });
  db.actions = [
    ai(1, 'Get the 7-day cube test results for the 1st floor slab', 'u-ce2', 'u-pm', -1, 'high', { type: 'tasks', id: 't-016' }, { details: 'Lab report from the 3 cube sets cast on the pour day. Needed before we de-shutter the 2nd floor.' }),
    ai(2, 'Confirm the lintel detail over the new 1.6 m entrance opening', 'u-arch', 'u-ce1', 2, 'normal', { type: 'drawings', id: 'dw-a-101' }, { details: 'See pinned comment 1 on A-101 rev B: only 120 mm bearing on the east side.' }),
    ai(3, 'Chase the AAC block plant for the delayed second lot (PO-0004)', 'u-proc', 'u-pm', 0, 'urgent', { type: 'purchaseOrders', id: 'po-0004' }, { createdOff: -1 }),
    ai(4, 'Book the concrete pump and 85 cum M25 for the 2nd floor slab pour', 'u-site', 'u-pm', 5, 'high', { type: 'workOrders', id: 'wo-004' }),
    ai(5, 'Scaffolding safety audit, north face', 'u-site', 'u-pm', -4, 'high', null, { createdOff: -6, doneOff: -3, doneNote: 'Two loose couplers fixed; toe boards added at the 2nd floor.' }),
    ai(6, 'Update labour contractor day rates for the new month', 'u-labour', 'u-pm', 7, 'normal', null),
  ];

  // A few notifications, as the app would have sent them.
  let nn = 0;
  const note = (userId, offset, hh, byUserId, text, ref, read = false) => ({ id: `nt-${++nn}`, userId, at: stamp(iso(start, TODAY_OFFSET + offset), hh), byUserId, text, ref, read });
  db.notifications = [
    note('u-pm', 0, '07:40', 'u-proc', 'sent PO-0009 (AAC blocks) for your approval', { type: 'purchaseOrders', id: 'po-0009' }),
    note('u-admin', 0, '07:40', 'u-proc', 'sent PO-0009 (AAC blocks) for your approval', { type: 'purchaseOrders', id: 'po-0009' }),
    note('u-ce2', -3, '09:00', 'u-pm', 'assigned you AI-001: Get the 7-day cube test results for the 1st floor slab', { type: 'actions', id: 'ai-001' }),
    note('u-arch', -3, '09:00', 'u-ce1', 'assigned you AI-002: Confirm the lintel detail over the new 1.6 m entrance opening', { type: 'actions', id: 'ai-002' }),
    note('u-proc', -1, '09:00', 'u-pm', 'assigned you AI-003: Chase the AAC block plant for the delayed second lot (PO-0004)', { type: 'actions', id: 'ai-003' }),
    note('u-site', -3, '09:00', 'u-pm', 'assigned you AI-004: Book the concrete pump and 85 cum M25 for the 2nd floor slab pour', { type: 'actions', id: 'ai-004' }),
    note('u-pm', -3, '17:30', 'u-site', 'completed AI-005: Scaffolding safety audit, north face', { type: 'actions', id: 'ai-005' }, true),
    note('u-arch', -2, '11:20', 'u-ce1', 'commented on A-201 rev A', { type: 'drawings', id: 'dw-a-201' }),
    note('u-arch', -1, '11:20', 'u-ce2', 'commented on A-301 rev A', { type: 'drawings', id: 'dw-a-301' }),
    ...['u-pm', 'u-ce1', 'u-ce2'].flatMap((u) => [
      note(u, -3, '09:30', 'u-arch', 'uploaded A-201 rev A “South elevation” for review', { type: 'drawings', id: 'dw-a-201' }),
      note(u, -3, '09:34', 'u-arch', 'uploaded A-301 rev A “Section A–A” for review', { type: 'drawings', id: 'dw-a-301' }),
    ]),
  ].sort((a, b) => b.at.localeCompare(a.at));
  db.activity.unshift({ id: 'ac-9', at: stamp(todayIso, '07:40'), userId: 'u-proc', text: 'sent PO-0009 for approval', ref: { type: 'purchaseOrders', id: 'po-0009' } });

  // Material indents from site: three already ordered (linked to their POs), one approved and waiting
  // for procurement, one waiting for the project manager's approval.
  {
    const ind = (n, by, dateOff, needOff, task, lines, status, extra = {}) => {
      const d0 = iso(start, Math.min(dateOff, TODAY_OFFSET));
      const events = [{ at: stamp(d0, '09:15'), by, action: 'raised', note: '' }];
      if (status !== 'submitted') events.push({ at: stamp(addDays(d0, 1), '11:00'), by: 'u-pm', action: 'approved', note: '' });
      if (extra.po) events.push({ at: stamp(addDays(d0, 2), '15:00'), by: extra.poBy || 'u-proc', action: 'po_drafted', note: extra.po.map((x) => `PO-${String(x).padStart(4, '0')}`).join(', ') });
      return { id: `ind-${String(n).padStart(4, '0')}`, no: `IND-${String(n).padStart(4, '0')}`, date: d0, neededBy: iso(start, needOff), purpose: extra.purpose || '', taskId: taskId(task), locationId: extra.loc || null, notes: '', lines: lines.map(([sku, qty, note = '']) => ({ itemId: itemId(sku), qty, note })), requestedBy: by, status, events };
    };
    db.indents = [
      ind(1, 'u-site', 116, 132, 'T-016', [['MAT-004', 180, 'M25, pumpable; call-off per pour']], 'approved', { po: [3], purpose: '1st floor slab', loc: 'loc-2' }),
      ind(2, 'u-site', 143, TODAY_OFFSET + 5, 'T-020', [['MAT-002', 10], ['MAT-003', 8]], 'approved', { po: [5], purpose: '3rd floor slab steel', loc: 'loc-4' }),
      ind(3, 'u-ce1', TODAY_OFFSET - 2, TODAY_OFFSET + 10, 'T-030', [['MAT-013', 220], ['MAT-014', 60]], 'approved', { po: [7], poBy: 'u-pm', purpose: 'Plumbing first-fix' }),
      ind(4, 'u-site', TODAY_OFFSET - 3, TODAY_OFFSET + 14, 'T-035', [['MAT-015', 1100, 'Same batch / shade for all floors'], ['MAT-001', 260]], 'approved', { purpose: 'Floor tiling, all floors' }),
      ind(5, 'u-site', TODAY_OFFSET - 1, TODAY_OFFSET + 21, 'T-042', [['MAT-018', 60]], 'submitted', { purpose: 'External painting' }),
    ];
    for (const [poN, indN] of [[3, 1], [5, 2], [7, 3]]) db.purchaseOrders.find((p) => p.no === `PO-${String(poN).padStart(4, '0')}`).indentId = `ind-${String(indN).padStart(4, '0')}`;
    db.notifications.unshift({ id: 'nt-ind-5', userId: 'u-pm', at: stamp(iso(start, TODAY_OFFSET - 1), '09:15'), byUserId: 'u-site', text: 'raised indent IND-0005 (1 item) for your approval', ref: { type: 'indents', id: 'ind-0005' }, read: false });
  }

  // Quality checks: every task needs QC. Finished work has been inspected (a few failed and were
  // repaired first). Of the finished tasks with nothing started after them, the latest failed its
  // check a day ago and waits for repair; the one before was repaired yesterday and waits for a re-check.
  {
    const add = workdayAdder(db.project);
    const succOf = (id) => db.tasks.filter((x) => x.prerequisites.includes(id));
    const started = (x) => x.status !== 'not_started';
    const done = db.tasks.filter((t) => t.status === 'done').sort((a, b) => a.actualEnd.localeCompare(b.actualEnd));
    const free = done.filter((t) => !succOf(t.id).some((x) => started(x) || NOT_YET_STARTED.has(x.no)));
    const failing = free.at(-1);
    const recheck = free.at(-2);
    const daysAgo = (n, t) => {
      const d = addDays(todayIso, -n);
      return d < t.actualEnd ? t.actualEnd : d;
    };
    const FAILS = [
      'Honeycombing at two column bases — chip out, grout and make good.',
      'Cover blocks missing along the slab edge; bars touching the shuttering.',
      'Corner column out of plumb by 12 mm — realign the shuttering before the next lift.',
      'Two courses out of line and joints not raked — redo the top courses.',
    ];
    let qn = 0;
    const rec = (t, kind, result, notes, date, by) => {
      qn++;
      return { id: `qc-${String(qn).padStart(4, '0')}`, no: `QC-${String(qn).padStart(4, '0')}`, taskId: t.id, kind, result, notes, date, by, at: stamp(date, kind === 'repair' ? '16:00' : '11:00') };
    };
    db.inspections = [];
    for (const t of db.tasks) t.qcRequired = true;
    done.forEach((t, i) => {
      const by = i % 2 ? 'u-ce1' : 'u-ce2';
      const limit = [todayIso, ...succOf(t.id).filter(started).map((x) => x.actualStart)].sort()[0];
      const clamp = (d) => (d > limit ? limit : d < t.actualEnd ? t.actualEnd : d);
      if (t === failing) {
        db.inspections.push(rec(t, 'inspection', 'fail', FAILS[0], daysAgo(1, t), by));
        return;
      }
      if (t === recheck) {
        db.inspections.push(rec(t, 'inspection', 'fail', FAILS[3], daysAgo(3, t), by), rec(t, 'repair', null, 'Top courses relaid and joints raked.', daysAgo(1, t), 'u-site'));
        return;
      }
      const d1 = add(t.actualEnd, 1);
      const d2 = add(d1, 1);
      const d3 = add(d2, 1);
      if (i % 6 === 3 && d3 <= limit) {
        db.inspections.push(rec(t, 'inspection', 'fail', FAILS[(i / 6 | 0) % FAILS.length], d1, by), rec(t, 'repair', null, 'Done as instructed.', d2, 'u-site'), rec(t, 'inspection', 'pass', '', d3, by));
      } else {
        db.inspections.push(rec(t, 'inspection', 'pass', i % 4 ? '' : 'Checked against the drawing — OK.', clamp(add(t.actualEnd, 1 + (i % 2))), by));
      }
    });
    db.inspections.sort((a, b) => a.at.localeCompare(b.at));
    var qcCount = qn;
  }

  db.counters = { indents: 5, templates: 2, inspections: qcCount, tasks: 52, items: 22, vendors: 12, purchaseOrders: 9, workers: 18, workOrders: 9, labourContractors: 2, labourPayments: lp, grn: grnN, subcontracts: 1, actions: 6 };
  return { db, files };
}

export function sanityCheck(db, today) {
  return computeSchedule(db.project, db.tasks, today);
}
