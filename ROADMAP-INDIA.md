# India roadmap — progress

Built one item per loop iteration, each tested on a scratch copy (never on `data/`).

| # | Item | Status |
|---|---|---|
| 0 | Indian ₹ formatting (lakh/crore), units list, vendor units (brass), Pune sample | Done |
| 1 | GST on POs: vendor GSTIN, item HSN + GST rate, CGST/SGST vs IGST by state, GST in landed cost | Done (iteration 1) |
| 2 | Labour contractors with headcount attendance per category | Done (iteration 2) |
| 3 | Weekly advance (kharchi) ledger and settlement | Done (iteration 3) |
| 4 | Photos on diary entries and deliveries | Done (iteration 4) |
| 5 | Working calendar (weekly off, holidays) in the scheduler | Done (iteration 5) |
| 6 | Festival labour dips and monsoon productivity factor | Done (iteration 6) |
| 7 | GRN with challan and vehicle number | Done (iteration 7) |
| 8 | Cement/steel theoretical vs actual consumption check | Done (iteration 8) |
| 9 | Subcontractor RA bills from a measurement book (TDS, retention, advance recovery) | Done (iteration 9) |
| 10 | Installable PWA with offline queue for site entries | Done (iteration 10) |
| 11 | Hindi UI option | Done for site screens (iteration 11) |
| 12 | WhatsApp share of the daily report | Done (iteration 12) |

## Notes per iteration

**1 — GST.** `public/js/gst.js` holds the rules (shared by server and browser). Rates live on each item
and are copied onto PO lines when drafted. Vendor without GSTIN = unregistered, no GST. Site state is set
under Admin → Project; same state → CGST + SGST, other state → IGST. "GST in material cost" (default yes,
since input credit is usually blocked for building your own property) adds GST to stock valuation on
receipt. Sample rates are illustrative — check current notifications.

**2 — Labour contractors.** Workforce → Labour contractors: each contractor has categories with a day rate per head.
The site diary records headcount per contractor category and task; a new day starts from the previous entry's
headcount. Each line keeps the rate it was logged at, so changing a rate doesn't rewrite past costs. Labour cost,
people on site and crew hours include contractor heads (8 h a head). A contractor with diary history can't be
deleted, only set inactive. Also fixed: a rejected create no longer uses up a number (no gaps in PO/LC numbering).

**3 — Kharchi ledger.** Click a labour contractor to open its ledger: earned since the last settlement (from diary
headcount), advances not yet deducted, and net due. *Pay advance* records cash/UPI/bank advances. *Settle* closes a
period up to a chosen date: earned − advances = amount paid; if advances were more, the rest carries forward as a new
advance. The app works settlement amounts out itself (`public/js/labour.js`, shared with the preview). Once settled,
headcount on those days is locked (notes can still be edited); settlements and deducted advances can't be deleted.
The app only records payments; it doesn't make them.

**4 — Photos.** Diary entries get *Site photos*; placed purchase orders get *Delivery photos* (challan, truck number,
material). The phone camera opens directly; photos are shrunk in the browser to ~1600 px JPEG before upload (a 10 MB
image went up as tens of KB), with an optional caption and, if ticked, the phone's location. Files live in
`data/uploads/ph-*.jpg`; deleting a photo, diary entry or draft PO removes its files. Only roles that can write the
diary (or purchasing/inventory for deliveries) can add photos.

**5 — Working calendar.** Admin → Project → Working calendar: tick the weekly day off and list holidays. Task
durations are now working days; the engine (`makeCalendar` in `public/js/schedule.js`) skips offs and holidays for
planned and forecast dates, and counts float in working days (a task ending Saturday before a Sunday off is still
critical). The Gantt shades non-working days. A project with no calendar set behaves exactly as before, so existing
data doesn't shift until you turn it on. The sample uses Sundays off plus Maharashtra holidays (verify festival dates
each year) and now starts far enough back to have 150 working days behind it.

**6 — Slow periods.** Admin → Project → Slow periods: name, dates, output % and whether it hits all work or only
outdoor (weather-sensitive) work. A working day inside one only delivers that share of a day, so tasks running
through it are stretched in both plan and forecast (e.g. 10 days of earthworks at 50% monsoon output take 20 working
days). Task pages show which periods add how many days; the overview warns 3 weeks ahead ("Diwali–Chhath: 60%
output · 3 tasks stretched"). The sample has Monsoon 2026/2027 (outdoor 70%), Diwali–Chhath (all 60%) and Holi
(all 75%); its history was regenerated on that calendar and now starts ~180 working days back.

**7 — Goods received notes.** *Receive delivery* now records a numbered GRN: challan/invoice number and date,
vehicle number (checked against Indian formats incl. BH series; HAND for hand delivery), e-way bill number, and per
line the accepted and rejected quantity with a reason. Only accepted material enters stock; rejected stays due on the
PO. The form shows the load's value incl. GST and asks for an e-way bill above the threshold set in Admin → Project
(default ₹50,000). Each PO lists its GRNs, and each GRN prints (via a hidden frame, so it works where pop-ups are
blocked) with signature lines for storekeeper, site engineer and driver.

**8 — Consumption check.** Set *Allowed wastage %* on a material (Inventory → Edit; e.g. cement 2%, steel 3%).
Inventory → *Consumption check* compares, for finished tasks, the planned quantity with what they actually took
(the larger of what was issued and what the diary logged), plus general use and stock-count losses, and flags
anything over the allowance with the value of the excess. Material on running tasks is shown as work in progress,
not judged. Each material's page breaks it down by task; the overview raises an alert. Logic in
`public/js/consumption.js`. Also fixed: the overview's "Needs attention" list now sorts by severity and says how
many items are below the cut (it used to drop anything past 12 silently).

**9 — Subcontracts & RA bills.** New *Subcontracts* page (On site). A subcontract has the subcontractor's PAN,
GSTIN, BOQ items (code, description, unit, rate, contract qty), retention %, and a mobilisation advance with a
recovery %. Engineers enter the **measurement book** (nos × L × B × D, deductions for openings). *Prepare RA bill*
takes every unbilled measurement up to a date and shows previous / this bill / up-to-date quantities, gross, GST,
TDS (individual/HUF vs others from the PAN's 4th letter, higher rate without PAN, no TDS within the per-bill and
yearly limits with catch-up once the yearly limit is crossed), retention, advance recovery and other deductions →
net payable. Certifying locks its measurements; bills print with signature lines, can be marked paid, and only the
latest unpaid bill can be cancelled. All rates and limits are in Admin → Project → Subcontract billing. Two new
permissions, *measure* and *billing*, are added to suitable roles automatically on existing databases (version 2).
Maths in `public/js/billing.js`.

**10 — Installable app, works offline.** `manifest.webmanifest` + icons make it installable ("Add to Home screen").
The service worker (`public/sw.js`) loads app files and data from the network first and falls back to the copy
saved on the phone, so the app opens with no signal and says it's showing saved data. Site entries made offline —
diary, measurements, labour advances, photos, deliveries (GRN) — are kept in the phone's IndexedDB
(`public/js/offline.js`) and sent in order when the connection is back (or after signing in again if the session
expired); the top bar shows "N to send". Entries the server rejects are kept with the reason and can be discarded.
Anything else (approvals, settings, deletions) says it needs a connection. Signing out clears saved data from the
phone (and warns if entries are still waiting). Service workers need HTTPS when the app is hosted (localhost is fine).

**11 — Hindi.** English is the default. Language is a personal setting under *My settings* (gear button in the top bar, which also has Change password); it's kept per device. Translated:
navigation, top bar, sign-in, offline messages and sync, and every screen site staff use daily — site diary page
and form (weather, attendance, contractor headcount, materials, progress, notes), site/delivery photos, the
delivery (GRN) form, the measurement-book form, and labour advances. Office screens (overview dashboards,
schedule, purchasing lists, vendors, admin, billing) are still English; names, task names and other data stay as
entered. Strings live in `public/js/i18n.js` (English source → Hindi), so more screens or another language
(Marathi, Tamil…) can be added there. Devanagari uses Noto Sans Devanagari.

**12 — WhatsApp daily report.** Each diary entry has *Share report*: a WhatsApp-formatted summary (weather,
manpower by own crew and contractor category, work and progress, materials used, deliveries with challan and
vehicle, notes, overall % and forecast handover). It opens for editing first; on a phone *Share…* opens the share
sheet (pick the WhatsApp group, with up to 6 of that day's photos attached where supported); on a computer it opens
WhatsApp (wa.me) with the text ready; *Copy* is always there. Nothing is sent automatically, so there's no WhatsApp
Business account or per-message cost. Code in `public/js/report.js`.

## Roadmap complete

All 12 items are built and tested on scratch copies. Possible next steps: Hindi for the office screens, RERA
quarterly progress report, construction-linked payment plan for flat buyers, retention release at the end of the
defects period, multi-project support.
