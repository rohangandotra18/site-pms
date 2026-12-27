# Site PMS — construction project dashboard

A project management system for planning and running the construction of a building. It needs
no installs beyond Node.js (22.13 or newer, for the built-in SQLite), and has no dependencies.

```bash
npm start          # http://localhost:3000
npm run reset      # restore the sample project, then start (everyone keeps their password)
npm run logins     # issue new passwords for everyone → data/logins.txt
```

**Sign-in details** for every role are in `data/logins.txt`, created on first run. Keep it private,
have people change their passwords (lock icon, top right), then delete the file.

The first run creates the SQLite database `data/pms.db` with a sample **G+3 residential building in Pune** (prices in ₹, Indian vendors and crews, monsoon weather in the site diary). The sample starts
about 180 working days before today, so the dashboards always show work in progress. Use **Admin → Data** to
switch to a blank project when you're ready to enter your own.

## Modules

| Module | What it does |
|---|---|
| **All projects** | Every project you can open, side by side: progress, forecast handover against plan, money spent so far against budget and the forecast final cost (the same figures as each project's Cost & budget page), and what is late (tasks, QC, indents, deliveries), plus your unread notifications in each. Switch project from its name in the top bar. Administrators create projects here (optionally copying phases, the working calendar, settings, vendors with price lists, the material list, activity templates and the workforce from another project) and archive finished ones. |
| **Overview** | A greeting with what needs attention today, progress, **expected handover at the current pace** against the target, today's timed work for the team, cost to date, a **3-week look-ahead** (work starting soon and what it still needs), phase progress, what's ready to start, the critical path, and a "needs attention" list (overdue tasks, material shortfalls, late deliveries, drawings to review, orders awaiting approval, overdue action items) that filters by area (schedule, materials, quality, drawings, approvals, site) and shows everything on request. Managers get an **Assign** button on each issue: it opens *Assign work* already filled in — what to do, a suggested person (the task owner, procurement, the WO supervisor…), a due date and priority by severity — linked to the record; issues someone is already on show their name and due date instead, and **Nobody on it** lists the rest. The key figures show the last 7 days: progress gained against the plan (with an 8-week trend line), tasks finished, and money spent — for people who can see Cost & budget, the same **Spent so far** and forecast final cost as that page (diary labour, deliveries received and RA bills); for anyone else, an estimate from labour earned + deliveries received. A **Money** card (for people who can see Cost & budget) shows spent, on order, payments due in 30 days, money needed in the next 3 months and the forecast final cost. **Customise** hides cards you don't need and changes their order (saved for you on that device; Reset puts it back). **Progress report** prints a weekly or monthly report — see [Progress report](#progress-report). |
| **Calendar** | Everyone's work on one calendar: assigned work (with its times), the schedule tasks each person owns and the work orders they supervise. **Week** shows a row per person, with multi-day work as bars and each person's estimated hours per day (flagged when over the project's working day); **Month** shows the grid; **Agenda** lists the next two weeks (the default on phones). Filter by person and by kind. Managers click an empty day on someone's row to assign them work, and **drag** assigned work to another day — or onto another person's row to hand it over. **Add to phone calendar** downloads a `.ics` file of the open work for the person shown (or everyone) to open in a phone, Google or Outlook calendar. **Print week** prints a one-page A4 roster for the notice board: a row per person, a column per day, each person's open work with its times. On a phone, tap a day in Month to see its agenda. |
| **Pace & forecast** | How fast the site is really working and when it will finish at that pace (see [How the forecast works](#how-the-forecast-works)): expected completion with a likely range, current pace against the pace needed to hit the target handover, schedule performance, and the **project buffer** left, with a green / amber / red zone. Weekly pace chart, a **what-if slider** (finish date and buffer at 50–200% of today's pace), each **phase** and each **task** with its due date, forecast or actual finish, days early or late, completion and buffer (working days it can slip before handover moves, and the latest day it can finish). **Export** downloads the task list as a CSV for Excel or Google Sheets. **How to catch up** lists where time can be won back: ready tasks on or near the critical path that haven't started, urgent work with no owner, and the critical tasks slipping most — managers can **Assign** each one in a click. |
| **Cost & budget** | Where the money stands (see [Cost & budget](#cost--budget)): the budget, what has been **spent** (labour from the site diary, deliveries received, RA bills certified) and is still **on order**, the **value of the work done** against what that work cost, and the **forecast final cost** against the budget. A month-by-month chart of planned value, value of work done and its cost, spending by month, every **phase** and **task** with budget, value done, cost so far, variance, what's on order and forecast final cost (filter: over cost, no cost recorded, under way; **Export** to CSV), the tasks costing more than their work is worth, the **payments due in the next 30 days** (certified RA bills not paid, labour contractor balances, deliveries due), with retention held and the value of materials in store, and **money needed month by month** until handover — labour and subcontract work still to do, materials still to buy, placed orders and bills due — for arranging funds (**Export** to CSV). Work done with little or no cost recorded is flagged and counted at full budget. |
| **My work** | Each person's day — **My schedule today** first (their timed work in order, the tasks they own and the work orders they supervise that run today, with a tick to mark work done) — then decisions waiting on them (orders to approve, drawings to review, approved orders to place), their **action items**, the tasks they own, the work orders they supervise, and their **notifications**. Managers also get the **Team** board — see [Managing the team](#managing-the-team). |
| **Schedule & tasks** | Tick tasks in the list (or filter by a floor and tick the top box for the whole floor) to **copy them to other floors** — links between them are kept on each floor, other prerequisites are matched to the same activity on the new floor, and each floor can wait for the one below — or to **change** owner, phase, floor, duration, wait, QC or weather on all of them at once, or delete them. A task's drawer also has **Copy to floors**. Numbered tasks (T-001…) grouped by phase, each with an **owner** (the person responsible; filter the list by owner or "Mine"). Each task lists its **prerequisites**: the tasks that must finish first. List view and a Gantt timeline with the critical path, dependency lines, the original plan, a today line, each open task's **buffer** (a dotted tail: how far it can slip before handover moves) and its **due date** (a tick, red when the forecast is past it). In the list, click a phase's header to fold it; on projects over 150 tasks finished phases start folded and long phases show their first 40 tasks with **Show all** (a search always shows every match). Each task drawer shows what it waits on, what it unlocks, the materials it needs (with stock check), its work orders and linked drawings. |
| **Floors** (in Schedule) | **Locations**: blocks or towers and their floors or units (add a whole tower at once: Stilt, 1st … 13th floor, Terrace). **Activity templates**: the activities repeated on every floor, numbered, with durations, which earlier activities each waits on, which activities of the *floor below* it waits on, a wait in working days (curing), and QC on or off. **Apply** a template to any floors and each gets its own tasks, linked floor to floor; or make a template from the tasks already on a floor. The **matrix** shows every activity against every floor, coloured by status (done, in QC, running, ready, waiting, overdue), with each floor's progress. |
| **Site diary** | One entry per working day: who was on site, hours against each task (timesheets), **contractor headcount per category** (copied from the previous day to adjust), materials used, observed weather, hours lost, progress on running tasks, notes and **site photos** (taken straight from the phone camera, shrunk before upload, optionally with location). **Share report** turns an entry into a WhatsApp-ready daily report (share sheet on phones, WhatsApp Web on computers, or copy). Saving deducts stock, updates labour cost and moves task progress, all in one database transaction. Material logged against a task comes out of what was already issued to that task first, so it isn't deducted twice. |
| **Subcontracts & RA bills** | Subcontracts with BOQ rates, PAN/GSTIN, retention and mobilisation advance. Engineers record the **measurement book** (nos × L × B × D); **RA bills** take the unbilled measurements up to a date and deduct TDS (rates and limits from Admin → Project), retention, advance recovery and other deductions. Bills print for signatures and are marked paid when settled. |
| **Quality checks** | Completed work is inspected (QC). If it fails, the task owner gets it back to repair, then it is re-checked until it passes. Each step has a planned date in working days (Admin → Project → Quality checks: inspect within 2 days, repair within 1, re-check within 1 by default) and is flagged when late. Tasks after one that is still in QC wait until it passes, unless you switch that off. Inspections need the **QC** permission (administrator, project manager and civil engineer by default); a repair can be logged from the site. Photos of defects, repairs or test reports go on each check, and QC entries made with no signal are sent later. Switch QC on or off per task in its Edit form. |
| **Weather** | Live 14-day forecast for the site (Open-Meteo, free, no key). It is checked against every weather-sensitive task (concrete pours, earthworks, roofing, external finishes, crane lifts), and conflicts are flagged on the task, the schedule and the overview. |
| **Work orders** | Assign crews to a task with dates, priority, instructions and a **supervisor** (the engineer who sees it through). A work order can't start until its task's prerequisites are done. Starting one also starts the task. |
| **Workforce** | Workers, trades, crews and day rates, plus who is on which work order. **Labour contractors** (thekedars) list their categories and day rate per head (mason, helper, carpenter…), with man-days and cost for the last 30 days. Each contractor has a **ledger**: weekly advances (kharchi) and settlements, where earnings from the diary minus advances give the amount to pay. Settled days are locked. |
| **Inventory** | Stock on hand vs. reorder level (with a **suggested reorder level** from how fast the item is actually used: daily use over the last 90 days × the vendor's lead time + 25%), what's on order, and what upcoming tasks need (next 30 days and the rest of the job). Flags shortfalls, lets you adjust stock or issue it to a task, and has a one-click **Reorder** that drafts a PO with the cheapest vendor. A **consumption check** compares what finished work used of cement, steel, concrete and so on with what it should have needed, against an allowed wastage % per material. |
| **Indents** | Requests for materials from site: items, quantities, a needed-by date, and optionally the task and floor (raise one from the Indents page, from a task's materials or from an inventory item). A manager approves it, or it goes straight to procurement if Admin → Project says no approval is needed. Procurement turns it into draft **purchase orders, one per vendor** (cheapest vendor suggested), and places them as usual. Each line shows how much is on order, how much has arrived and what is left to order; late indents (past their needed-by date) and deliveries due after it is needed are flagged. Indents can be sent back, changed and resent, cancelled, or closed when the rest isn't needed. Each indent shows how long it took from raised to approved to ordered to received, and prints as a signed indent form. Needs the **Indent** permission (site supervisor, storekeeper, civil engineer, procurement and managers by default). |
| **Purchase orders** | Draft → (approval) → place → receive (full or partial). Orders above the **approval limit** go to a manager first. Receiving adds the stock to inventory and updates the average unit cost. Late deliveries are flagged. Receiving needs the **Receive deliveries** permission, which storekeepers have, so the store can do the goods receipt without being able to raise orders. Placed orders take **delivery photos** (challan, truck number, material). Every receipt is a numbered **goods received note (GRN)** with challan, vehicle and e-way bill numbers and accepted vs rejected quantities, printable for signatures. **GST** is worked out per line from each item's HSN rate: CGST + SGST when the vendor's GSTIN is in the site's state, IGST otherwise, none for unregistered vendors. |
| **Vendors** | Supplier directory with **price lists and lead times per material**, price comparison across vendors, and order history and spend. A vendor can quote in **its own unit** (sand by the brass, AAC blocks by the cum) while you stock in yours; the app converts, and reorders round up to whole vendor units. |
| **Architectural plans** | Drawing register with revisions. Each drawing records its discipline, the **floors / block** it covers, grid lines, sheet size, scale and who prepared it, and follows the project's **upload standards** (below). Filter the register by floor. The **plan viewer** lets engineers zoom, pan and pinch, **pin numbered comments to exact spots**, overlay-compare a revision with the previous one, and **approve** or **request changes**. Drawings link to the tasks they govern. Uploads accept PDF, PNG, JPG, WebP and SVG; images and SVGs get pinned comments, and PDFs open in the browser's viewer. |
| **Oversight** | For administrators and anyone who can manage the team. **People**: for each person over the last 7 / 30 / 90 days or the whole project — tasks, work orders and action items finished and how many on time, average days late, what's overdue now, uploads, QC fails on their tasks, and when they were last active; click a person for their full record. **Timeline**: every change with its exact time and who made it, filtered by person and kind (completions, uploads, reviews, materials). **Completions**: when each task and work order was marked complete (date and time), by whom, against its planned date. **Uploads**: every drawing revision and site photo with upload time, size, floor, category and review. |
| **Admin** | Team members and roles, an editable **permission matrix**, project settings (start date, budget, currency, number & date style, PO approval limit), phases, a full activity log, a **data check**, and data export/reset. |

## Managing the team

Everything here needs the **Manage the team** permission (project manager and administrator by default; tick it
for other roles under Admin → Roles & permissions).

- **Owners.** Every task can have an owner and every work order a supervisor: the one person responsible. They're
  notified when it changes, starts or finishes, when its materials are issued or delivered, and when a drawing linked
  to it is uploaded or approved. When a task finishes, the owners of the tasks it unlocks are told they can start.
- **Team board** (My work → Team): who is carrying what — open action items, tasks running, ready and owned, work
  orders, what's overdue, and when each person was last active. **Work with no owner** lists unfinished tasks
  starting within 30 days and active work orders that nobody is responsible for (or whose owner has been
  deactivated); tick them, pick a person and assign them in one go.
- **Action items** (shown as **Assign work** to managers) are instructions with a due date: "get the cube test report",
  "chase the block plant". Assign one to anyone (from My work, the Team board, the Calendar, quick search, or a task,
  work order or purchase order), and it stays on their list until they mark it done, with a note on the outcome.
  Optionally give it a **start date and time**, a **due time** (it counts as overdue once that passes) and
  **estimated hours** (added up per person per day on the Calendar). **Repeat** it every day, every working day
  (skips weekly offs and holidays) or every week up to a date — one item per day or week, up to 60, and the person
  gets a single notification; **Stop repeating** removes the rest. You see what you handed out under
  **I'm following up**, can send a **reminder** (at most once an hour), or move it with **+1 day / +1 week**.
  Anyone who can make changes can keep action items for themselves.
- **Asking for more time.** The person doing an action item can **ask for more time**: a new due date and time and
  a reason. It goes to whoever assigned it (in their **Needs my decision**), who approves (the dates move) or
  declines with a note; either way the person is told.
- **Reminders and overdue alerts.** While the app is open, each person gets a pop-up 15 minutes before their timed
  work starts, 30 minutes before it's due and when it's due. The first time an action item goes overdue, both the
  person doing it and whoever assigned it are notified (once; changing the due date starts the clock again).
- **Purchase order approval.** Set **PO approval needed above** under Admin → Project settings (off by default).
  Orders above it, including GST, are sent to the managers instead of the vendor; they approve, or send it back with a
  reason, from My work or the order itself. Procurement is told either way and places approved orders. A manager's
  own order over the limit is placed directly and recorded as approved by them. Every step is kept in the order's
  **approval trail**.

### Who hears about what

Each person has an inbox (the bell, top right; My work → Inbox). Nobody is notified about their own changes.

| Event | Who is told |
|---|---|
| Task owner set, task started / completed / put on hold | The owner (managers too when it goes on hold) |
| A task finishes and unlocks the next one | The next task's owner (managers, if it has no owner yet) |
| Work order started, completed, cancelled or reopened | The supervisor, the task's owner and whoever raised it |
| Work order supervisor set, or its dates moved | The supervisor |
| Order sent for approval / approved / sent back | Managers / the requester |
| Order placed, received (with any rejected lines) or cancelled | Whoever raised it and the linked task's owner |
| Stock drops to its reorder level (issue, diary use or adjustment) | Everyone with purchasing |
| Drawing revision uploaded | Reviewers, and the owners of tasks linked to it |
| Drawing approved / changes requested | The uploader (and, on approval, the linked tasks' owners) |
| Comment on a drawing / comment resolved | The uploader and others in the open comment thread / the comment's author |
| RA bill certified / paid; labour settlement | Managers / whoever certified it |
| Action item assigned, reassigned, re-dated, reminded / completed | The assignee / whoever created it |
| Action item goes overdue (first time) | The assignee and whoever created it |
| More time asked for / approved or declined | Whoever created the item / the assignee |

### Everyone stays current

- Open screens check for other people's changes every 15 seconds (and when you come back to the tab), and refresh
  themselves. If you're typing into a page (not a pop-up form), it waits and shows **New changes — refresh** instead.
- If someone changes a record while you have its edit form open, saving yours is refused with who changed what,
  rather than silently undoing their change. Close the form, open it again and make your change.

## On a phone, and with no signal

- Open the app in Chrome (Android) or Safari (iPhone) and choose **Add to Home screen**: it installs like an app.
- On a phone it opens on **Divisions** and shows a tab bar at the bottom: **Divisions**, **Capture**, **My day** and
  **Menu** (the full dashboard). Computers keep opening on the Overview; Divisions is also in the sidebar there.
  - **Divisions**: one card per phase (work type) with progress, forecast finish and what needs attention — tasks
    late, running, ready to start, still needing a drawing / material / work order in the next two weeks, and QC to
    do or failed. Tap a card for its tasks, filter by floor and by Open / Late / Done / All; tap a task for its full
    details, or the camera button to photograph it.
  - **Capture**: choose division → floor → task, add a caption if you like, then **Take photo** or **From
    gallery** (several at once). Photos are shrunk on the phone and land in the task's **Photos** section, which
    everyone sees on the dashboard. The last division and task are remembered. Anyone with site diary, schedule,
    QC or work order access can add task photos.
- With no signal it still opens, showing the data last saved on the phone, and says so at the top.
- **Site diary, measurements, labour advances, photos (including Capture), deliveries and QC entries** recorded offline are kept on the phone and
  sent automatically when the signal is back; the top bar shows how many are waiting. If the server rejects one
  (say, someone else already wrote that day's diary), it's kept with the reason so you can discard it.
- Other changes (approvals, settings, deleting) need a connection.
- Installing and offline use need the app to be served over **HTTPS** (or on localhost).

## Hindi

The app is in **English** by default. Anyone can switch their own device to Hindi under **My settings** (the gear
button in the top bar, next to their name): navigation, offline messages, the site diary, photos, deliveries (GRN),
measurements and labour advances are translated; office screens stay in English. The choice is kept on that
device only. Translations are in `public/js/i18n.js`.

## Indian formatting and units

- With the currency set to **INR**, amounts show the Indian way: ₹12,34,567, and ₹12.35L / ₹1.23Cr when shortened.
  Dates show day first (17 Nov 2026). Change this under **Admin → Project → Number & date style**.
- The date pickers follow the browser's or phone's own language setting, not this one.
- The unit box suggests common units: nos, bag, kg, MT, cum, sqm, sqft, cft, brass, rmt, L…

## GST

- Set the **site GST state** under Admin → Project, each vendor's **GSTIN**, and each material's **HSN code and GST rate**
  (Inventory → Edit). Rates are yours to keep current; the sample's are illustrative.
- A PO line keeps the rate it was drafted with. Totals everywhere include GST.
- "GST in material cost" (Admin → Project) decides whether GST is added to stock value on receipt. Keep it on when you
  can't claim input credit, which is usual when building your own property; ask your CA.

## How the forecast works

The schedule engine gives the **critical-path forecast**: when the job could finish if every remaining task runs at
its planned duration. **Pace & forecast** also measures how fast the site is actually working:

1. Work is counted in **task-days**: each task is worth its planned working days, so a 10-day slab counts ten times a
   1-day survey. Work done = duration × progress, rebuilt from actual start and finish dates.
2. **Pace** = task-days done per working day. The pace used is 60% the last four weeks and 40% the whole project, so
   a recent slowdown shows quickly without one odd week swinging it. The likely range comes from how much the weekly
   pace varies.
3. **At this pace** the job finishes after remaining task-days ÷ pace working days (weekly offs, holidays and slow
   periods respected). The **expected finish** is the later of that and the critical-path forecast.
4. The **target** is the **Target handover** under Admin → Project settings, or, if that isn't set, the planned
   finish plus the **schedule buffer %** (10% by default). **Buffer left** = working days between the expected finish
   and the target; how much of the planned buffer is used, compared with how far the work has got, sets the
   green / amber / red zone.

People who see only part of the project (their own tasks) see these figures for their part only, with a note saying so.

## How scheduling works

- A task can **wait a number of working days after its prerequisites** (curing, setting): it can't be planned to start before that. A task added after the project started is planned from the day it was added, so it isn't shown as late against a plan it was never part of.
- Durations are **working days**: the weekly day off and the holidays set under Admin → Project → Working calendar
  are skipped (and shaded on the timeline). With no calendar set, every day counts. Every dependency is finish-to-start.
- **Slow periods** (same screen) model days when the site is open but output drops: the monsoon for outdoor work,
  or Diwali–Chhath and Holi when migrant labour goes home. A task running through one is stretched by the lost
  output, its page says by how much, and the overview warns three weeks ahead.
- **Planned** dates are the original plan: calculated from the project start date and the prerequisites.
- **Forecast** dates use what has actually happened. Finished tasks use their actual dates, running
  tasks finish after their remaining work (from % progress), and nothing unstarted can begin before today.
- **Float** is how many working days a task can slip without moving handover. Zero float means it is on the
  **critical path**.
- **Start gates**: besides its prerequisites, a task can need an **approved drawing** (every drawing linked to it approved for construction), its **materials on site**, and a **work order** before it starts; tick which in the task's Edit form (materials is on by default; tasks with drawings linked need them approved). Each open gate has an *arrange by* date worked back from the forecast start (drawings 7 days before, materials the vendor's lead time + 3 days, work orders 2 days), and Overview flags anything due within a week or late. Until the gates are met only a manager can start the task, with a reason that is kept on it and sent to the owner and managers. Admin → Project → Start gates sets the days, or switches gates to warnings only, or off.
- The server enforces the rules. You can't start a task, or its work order, before its prerequisites
  are finished. Dependency loops are rejected. A finished task can't be reopened once later work has
  started on top of it.

## Roles

Built-in roles are administrator, project manager, planner, civil engineer, architect, site supervisor,
labour manager, storekeeper, procurement and viewer. The role decides what each person can change (the permission
matrix) and **what they see** (Admin → Roles & permissions → What each role sees):

| Role | Records they see | Modules |
|---|---|---|
| Administrator, project manager (anyone who can manage the team) | Everything, plus **Oversight** | All |
| Planner, civil engineer, viewer | Everything | All (including Cost & budget) |
| Architect | Everything | Plans, schedule |
| Labour manager | Everything | Divisions, workforce, diary, weather, work orders |
| Site supervisor | **Only their own**: tasks they own, work orders they supervise or raised, just the materials and drawings those need | Divisions, schedule, work orders, diary, QC, weather, inventory, indents, plans |
| Storekeeper, procurement | **Material work**: tasks that need materials and their work orders, plus all stock, indents and orders (vendors for procurement) | Work orders, inventory, indents, orders (+ vendors) |

- The server sends each person only those records and refuses changes to tasks and work orders outside them, so
  the limits hold on phones and offline too. Their dates still come out right: the tasks theirs wait on travel
  along as read-only "context" (name, dates, status only).
- Everyone has **My work**. Site supervisors see the materials their work needs (with stock, and an Indent button)
  and the drawings linked to it; stores and procurement see the work orders starting in the next two weeks and what
  they still need. A site supervisor with nothing assigned sees an empty page until a manager makes them owner or
  supervisor (My work → Team).
- Limit someone to particular sites by giving them “No access” on other projects (Admin → Team & access → edit).
- The activity log of other people, and other people's action items, are only shown to managers.

## Upload standards

Admin → Project → Upload standards (all editable; they apply to new drawings, uploads and photos):

- **Drawing numbers** can follow a format: `{DISC}` the discipline code, `{N}` digits, `{A}` letters, `{X}` letters
  or digits, anything else typed as is. `{DISC}-{N}` accepts A-101 or S-204 and checks the code matches the
  discipline. Empty = any number.
- **Disciplines** (code and name), **sheet sizes**, **scales**, allowed **file types** and the largest file.
- Whether a drawing must name its **floors / block**, be linked to a **task**, give **sheet size and scale**, and
  whether each revision must say **what changed**.
- **Site photos**: categories (Progress, Defect, Delivery, Safety…), the largest photo, and whether a caption or a
  floor is required. Task and QC photos take the task's floor automatically.
- Every task and work order records the exact time it was started and completed and by whom; every upload records
  who and when. Oversight shows them all.

### Signing in

- **First run:** everyone with an email address gets a random password, listed in `data/logins.txt`.
  If no active administrator ends up with a password (for example, the admin has no email), the app
  opens a setup screen instead, where you choose the administrator's email and password.
- The administrator sets passwords for new people under **Admin → Team & access**
  ("Set password") and shares it privately. Anyone can change their own password from the lock icon
  in the top bar. People without a password can't sign in.
- Passwords are stored as salted scrypt hashes and never leave the server, including exports.
  Sessions use an HttpOnly cookie and last 7 days. After 5 wrong attempts, sign-in is locked for a minute.
- Deactivating, deleting or resetting the password of a person signs them out everywhere.
- Forgotten admin password: another administrator can reset it. If there isn't one, stop the app
  and run `npm run logins`. That gives **everyone** a new password, listed in `data/logins.txt`.
- Sessions are kept in `data/sessions.db` (only a hash of each token), so restarting the server doesn't sign anyone out.
- The Android app (`android/`) signs in with `POST /api/auth/token` and sends a bearer token instead of the cookie.
- Every response carries security headers (Content-Security-Policy, X-Frame-Options, nosniff, Referrer-Policy and more).

The server only listens on `127.0.0.1` unless you set `HOST=0.0.0.0`. If you put it on the internet,
run it behind HTTPS with `PUBLIC_URL=https://your.domain TRUST_PROXY=1`: cookies then only travel over
HTTPS, HSTS is sent and plain HTTP is redirected. Full hosting steps are in [android/README.md](android/README.md).

## Data

- **Projects**: people (users, roles, passwords) and the list of projects are in `data/main.db` and are shared by every project. Each project's own data is a separate database: the first project is `data/pms.db`, later ones `data/projects/<id>.db`. Each person has a usual role and can have another role, or no access, on any project (Admin → Team → edit). Only administrators (of the whole system) change people and roles. `npm run reset` resets the first project only.
- `data/pms.db`: the first project's SQLite database, with one table per module (`tasks`, `dailyLogs`, `movements`,
  `items`, `vendors`, `purchaseOrders`, `workers`, `workOrders`, `drawings`, `users`, …). Open it with
  any SQLite tool. Back it up while the app is stopped, or use **Admin → Data → Download**.
- `data/uploads/`: uploaded drawing files and site photos (`ph-*.jpg`).
- **Admin → Data → Check data** checks every link between records (tasks, orders, diary, drawings, bills,
  action items…), stock on hand against its movement history, and statuses against their numbers. It only reports;
  it never changes anything. The server runs the same check each time it starts and prints anything it finds.
- A change that fails part-way (a validation error, a full disk) is rolled back completely: nothing half-done is kept.
- Before upgrading the database to a new version, the server copies it to `data/backup-before-v<N>-<date>.db`.
- Saves write only the rows that changed, so a long activity log or diary doesn't slow them down.
- `PORT=4000 npm start` changes the port.

## Look-ahead and progress report

**Look-ahead** (Schedule & tasks → Look-ahead, or *Open look-ahead* on the Overview) lists every task running or
due to start in the next 2, 3, 4 or 6 weeks with a bar across the days, and what each still needs before it can
start: the tasks before it, and its start gates — an approved drawing, materials on site, a work order — with the
date each has to be arranged by. Each task is marked **Late to arrange** (an arrange-by date has passed),
**Needs action** (something nobody has arranged yet), **Waiting** (only on earlier tasks, or on materials already
ordered / a drawing under review), **Ready** or **Running**; tasks with no owner or a weather risk are flagged too.
Filter by phase, floor, owner or search as in the list. **Print** gives an A4 landscape sheet with a column per
day for the weekly site meeting.

### Progress report

**Progress report** on the Overview prints (or saves as PDF, from the print window) a report for the client, owner
or head office for this week, last week, this month, last month or any dates you choose:

- key figures: progress now and the change in the period against the plan, expected handover against the target,
  tasks finished / started / running / overdue, people on site, rain days and hours lost, QC checks, drawings;
- the progress S-curve with the period shaded, and progress by phase (start and end of the period, planned, gap);
- work finished in the period (early or late against the plan) and work in progress;
- optionally the 3-week look-ahead, money (budget, spent so far, still on order, value of the work done against its
  cost and the forecast final cost — the same figures as Cost & budget — orders placed, deliveries received,
  labour from the diary and RA bills certified in the period, and the money needed in the next three months), the
  day-by-day site diary and up to nine photos taken in the period;
- the serious issues open today (and, in a manager's report, who is on each), quality failures and drawing
  revisions issued, and signature lines.

It is built from what is already in the app, so nothing extra has to be typed. People who see only part of the
project (role-limited) don't get the button, because their figures would cover only their own work.

## Cost & budget

The **Cost & budget** page (Planning → Cost & budget) works from what is already recorded; nothing extra has to be
typed. Two ways of counting money are kept apart:

- **Spent** is the cash view: labour from the site diary (named workers' hours ÷ 8 × day rate, contractor
  headcount × the day rate logged), deliveries received on purchase orders (each GRN at the order's prices, with
  GST) and RA bills once certified (gross + GST). **On order** is what is still to come on placed orders plus the
  unbilled balance of active subcontracts.
- **Cost of the work** is what the work done so far actually used: the same labour and RA bills, plus materials
  issued to a task or logged against it in the diary (whichever is more), at the item's average cost. Material bought
  and still in store isn't counted, so buying ahead doesn't look like an overrun.

Each task's **budget** is its labour / subcontract budget plus its materials at today's average cost. The **value of
work done** is each task's budget × its % complete; **planned by today** is each budget × how far through its planned
dates today is. **Variance** = value of work done − its cost (negative means the work is costing more than budgeted).

The **forecast final cost** is the cost so far plus what's left of every task's budget. If work so far has cost more
than it's worth, the rest is assumed to run over at the same rate; savings so far aren't assumed to continue (the
rest is taken at budget). Tasks done or under way with little or no cost recorded (under a quarter of the value of
their work — approval fees paid outside the app, say) are listed and counted at their full budget, so missing entries
don't make the forecast look better than it is. Costs not linked to a task (diary hours with no task, RA bills, which
aren't tied to tasks) count in the project total. Overheads that aren't booked to tasks (site staff, hire,
insurance) come out of the part of the project budget not given to tasks.

**Payments due** lists certified RA bills not yet paid, each labour contractor's balance at the next settlement
(earnings since the last settlement less advances), and deliveries expected in the next 30 days or already late.

**Money needed — month by month** is a guide for arranging funds (a bank drawdown, the owner's next instalment)
from now to the forecast finish:

- **Labour & subcontract**: what's left of each unfinished task's labour / subcontract budget (its budget × the part
  not yet done, raised at the cost rate if work is running over), spread over its remaining forecast working days;
- **Materials to buy**: the quantities unfinished tasks still need after what is in store and on order (the
  earliest-starting tasks take the stock first), at average cost, in the month the task starts;
- **Placed orders**: what's still to be delivered on each order, in the month it's expected (late ones now);
- **Bills & balances due**: certified RA bills not yet paid and labour contractor balances, now.

Retention held on RA bills is paid after the defects period, so it isn't in these months. Work already finished
with no cost recorded (fees paid outside the app) is not counted again.

Who sees it: administrators, project managers, planners, civil engineers and viewers by default; add it to other
roles under Admin → Roles & permissions → What each role sees (giving a role Cost & budget also sends it the diary,
orders and bills the page needs).

## Finding your way

- **Quick search** — press **Ctrl/Cmd + K** or **/** (or click the search box in the top bar): jump to any page,
  find a task, work order, material, purchase order, indent, vendor, drawing, worker, subcontract or action item by
  number or name, or start something new (assign work, new task, work order, purchase order, site diary).
- **?** lists the keyboard shortcuts. Your name (top right) opens My settings, password, the light / dark / auto
  theme and Sign out.

## Code map

```
server.js              HTTP server, REST API, validation and business rules
lib/seed.js            sample project (tasks, materials, vendors, crews, orders, users, roles)
lib/drawings.js        generates the sample drawing set as SVG sheets
lib/store.js           SQLite storage (node:sqlite), transactional, writes only changed rows
lib/integrity.js       the data check (Admin → Data, and at startup)
public/js/schedule.js  critical-path scheduling engine (shared by server and browser)
public/js/weather.js   weather rules per type of work (shared)
public/js/charts.js    SVG charts (S-curve, bars, progress ring)
public/js/pace.js      pace & completion forecast, project buffer, per-task and per-phase due dates and buffer
public/js/progress.js  cumulative progress over time (S-curve: planned and actual/forecast), for any set of tasks
public/js/lookahead.js look-ahead: work in the next weeks and what each task still needs (card, tab, printout)
public/js/progress-report.js  the printable weekly / monthly progress report
public/js/cost.js      cost & budget: spent, on order, value of work done vs its cost, forecast final cost, payments due,
                       money needed month by month
public/js/palette.js   quick search (Ctrl/Cmd + K or /): pages, records and quick actions
public/js/app.js       app shell, routing, drawers, modals, derived data
public/js/access.js    who sees what: role scopes and modules (shared by server and browser)
public/js/uploads.js   upload standards for drawings and photos (shared)
public/js/views/*.js   one file per module (mywork.js: My work, inbox, action items, team board; calendar.js;
                       forecast.js: Pace & forecast; cost.js: Cost & budget; oversight.js)
public/css/app.css     styles (light and dark)
```
