# Site PMS — Android app

Native Android app (Kotlin, Jetpack Compose) for site staff. It talks to the same server as the website,
through the same API and the same permissions: each person sees exactly what the website would show them.

Package `in.sitepms.app` (debug builds: `in.sitepms.app.debug`, so both can be installed side by side).
Min Android 8.0 (API 26), targets API 36.

## What's in this first build

- Sign in with the website email and password. Project switcher if a person has more than one project.
- **Divisions**: one card per phase with progress and tasks done.
- **My day**: tasks running now.
- **Menu**: open the full dashboard in the browser, switch English / हिन्दी, sign out.
- **Capture**: choose division → floor → task (grouped Running / Coming up / Done), category and caption,
  then **Take photo** or **From gallery** (up to 20 at once). The last division and task are remembered.
  Optional **Add location** asks for location permission only when ticked. Shows *My recent photos*.
  - Photos are shrunk on the phone to 1600 px JPEG (a 4000×3000 photo becomes ~100 KB). Re-encoding also
    removes the original's metadata (camera details, the phone's own GPS tags).
  - Every photo goes through an encrypted queue on the phone first, then a background job sends it, even with
    the app closed. "N to send" shows what's waiting. Photos the server refuses are kept with its reason until
    discarded. Signing out with photos waiting asks first.
  - Each photo carries an upload ID, so a resend after a dropped connection is stored only once.
  - No camera or storage permission is needed: the phone's camera app and Android's photo picker are used.
- **Diary**: the site diary, the same entry as the website. The list shows recent days, with **Today's diary**
  (hidden once today is written) and **A past day** (starts on the latest day without an entry). Tap a day to edit it.
  Needs the *site diary* permission.
  - The form covers weather (with *Fill from today's forecast*), hours lost, attendance by crew (hours + task),
    contractor headcount (copied from the last entry, as on the website), materials used (taken off stock),
    progress on running tasks, and notes.
  - New entries start like the website's: people on running work orders and active site staff at 8 h, and the
    forecast filled in.
  - Saves go through the same encrypted outbox as photos, so a diary written with no signal is sent later.
    It shows as "Waiting to send" in the list, and a second entry for the same day is blocked.
  - A new entry carries a client ID, so a resend after a lost answer is stored once and stock isn't taken twice.
    Edits carry the values as they were opened: if someone changed the entry meanwhile, the server refuses the
    edit with the reason instead of overwriting, and the app keeps it with **Discard**.
- **Deliveries** (Menu → Deliveries, for roles with receive, inventory or purchasing): open purchase orders,
  oldest expected first with late ones flagged, and recent goods received notes. Tap an order to receive it
  (needs the *Receive deliveries* permission).
  - The form matches the website's GRN: challan no. and date, vehicle no. (checked against the Indian format,
    or HAND), e-way bill, accepted and rejected quantity with reason per line, and a note. It shows the value
    accepted incl. GST and warns above the project's e-way bill threshold.
  - Photos of the challan or load attach to the order (category *Delivery*).
  - Queued through the encrypted outbox. While a delivery waits to send, the order's "still due" already
    allows for it, so the same goods can't be received twice from one phone.
  - Each GRN carries a client ID, so a resend after a lost answer is recorded once and stock isn't added twice.
- **Measurement book** (Menu → Measurement book, for roles with measure or billing): subcontracts with their BOQ,
  how much of each item is measured, and the measurements so far. **Add measurement** needs the *measure* permission.
  - The form matches the website's: BOQ item, date, location, nos × L × B × D/H (blank counts as 1) and a
    deduction tick for openings. It shows the quantity and value live.
  - It starts on the BOQ item and location you used last on that subcontract. **Add & measure the next one**
    keeps them and clears the dimensions, for measuring room by room.
  - Queued through the encrypted outbox. The BOQ progress already counts measurements waiting to send.
  - Each new measurement carries a client ID, so a resend is stored once. On the server this is generic in
    `createDoc` for `measurements` and `labourPayments`.
  - Editing or deleting a measurement is still done on the website. Billed measurements are locked there anyway.
- **Labour contractors** (Menu → Labour contractors, for roles with workforce): each active contractor with what's
  due. The ledger shows earnings since the last settlement (diary headcount × the rate logged, with man-days),
  advances still to deduct, and the net. It uses the same maths as the website (`data/Ledger.kt` mirrors
  `public/js/labour.js`).
  - **Pay advance** records an advance (kharchi): date, amount, cash / UPI / bank, reference and note. The app
    only records it and never sends money.
  - Queued through the encrypted outbox. The contractor's position already counts advances waiting to send.
    A resend is stored once.
  - **Settling up** is done on the website. The server refuses a settlement sent any other way.
- **Quality checks** (Menu → Quality checks, for roles with QC, site diary or schedule): finished tasks that need
  QC, grouped as failed (repair due), awaiting re-check, awaiting QC, and recently passed. Tap a task for its history
  and the next step: record the inspection or re-check (Pass / Fail; a fail needs notes on what to fix), or log the
  repair after a fail.
  - The steps follow the website's QC rules (`data/Qc.kt` mirrors `public/js/qc.js`). Due dates aren't shown in
    the app: they're counted in working days on the project calendar, which the website shows.
  - Inspections need the QC permission; repairs can also be logged with site diary or schedule.
  - Queued through the encrypted outbox. Steps queued offline already count, so a repair and the re-check after
    it can both be recorded with no signal, and they're sent in order. A resend is stored once.
  - Photos go on the task through Capture. A QC record made offline has no number until it's sent, so photos
    can't attach to it directly.
- Opens with no signal on the data last saved on the phone.
- Waiting changes go as soon as the app reaches the server (opening it or tapping refresh), not only at the
  next scheduled retry.

All the site screens agreed for the first release are built: Divisions, Capture, Diary, My day, Deliveries,
Measurement book, Labour advances and Quality checks. Office screens stay on the website.

## Security

**On the phone**
- The sign-in token and saved project data are encrypted (AES-256-GCM, Google Tink). The key is kept in
  the Android Keystore (hardware-backed on most phones), so copying the app's files gives nothing readable.
- Nothing goes into Android backups or device-to-device transfer. Signing out deletes the token and all saved data.
- The password is never stored, not even briefly in the app's saved state.

**On the network**
- Release builds only connect over HTTPS with modern TLS. The build fails if `pmsUrl` isn't `https://`, and
  plain HTTP is blocked by the network security config.
- Only the phone's built-in certificate authorities are trusted (user-installed certificates are ignored).
- Redirects aren't followed, so the token can't be carried to another address.
- Optional certificate pinning: set `pmsPins` in `gradle.properties` (see below).

**On the server** (changes in `server.js` and `lib/sessions.js`)
- The app signs in with `POST /api/auth/token` and gets a bearer token (30 days, extended while used).
  The website keeps its cookie. A token only works the way it was issued (app token ≠ cookie).
- Sessions are kept in `data/sessions.db` and survive restarts. Only a SHA-256 hash of each token is stored.
- Changing a password, deactivating a person or an admin resetting a password ends their app sessions too.
- With `PUBLIC_URL=https://…`: cookie becomes `__Host-` + `Secure`, HSTS is sent, HTTP is redirected to HTTPS.
- Every response carries security headers: Content-Security-Policy, X-Frame-Options, nosniff, Referrer-Policy,
  Permissions-Policy, Cross-Origin policies.
- Sign-in attempts are still rate limited, per real client IP when `TRUST_PROXY=1`.

## Build and test locally

Needs JDK 17 or 21 and the Android SDK (already set up on this Mac in `~/Library/Android/sdk`).

```bash
cd android && JAVA_HOME=$(/usr/libexec/java_home -v 21) ./gradlew assembleDebug
```

Debug builds talk to `http://10.0.2.2:3100`: the emulator's address for port 3100 on this computer.
Run a scratch copy of the server there (never the real `data/`). Use `-PpmsDebugUrl=...` to point elsewhere.

## Going live

### 1. Host the server over HTTPS

The app can't be published until the site is on a public `https://` address. A small VPS (2 GB RAM;
an Indian region such as Mumbai, for speed and data residency) with Caddy in front works well, since Caddy
gets and renews the certificate itself.

1. Point a domain (e.g. `pms.yourcompany.in`) at the server.
2. Copy the project, then run it with Node 22.13+ (as a systemd service so it restarts):
   ```
   PUBLIC_URL=https://pms.yourcompany.in TRUST_PROXY=1 PORT=3000 node server.js
   ```
   Leave `HOST` unset, so Node only listens on 127.0.0.1 and only Caddy can reach it.
3. `/etc/caddy/Caddyfile`:
   ```
   pms.yourcompany.in {
       reverse_proxy 127.0.0.1:3000
   }
   ```
4. Encryption at rest on the server: use a provider whose disks are encrypted (most are by default; check), and
   keep encrypted off-server backups of `data/` (e.g. `restic` to object storage).
5. Firewall: open only 22 (SSH, keys only), 80 and 443.
6. Delete or deactivate the `Test …` accounts before real use.

### 2. Point the app at it

In `android/gradle.properties` set `pmsUrl=https://pms.yourcompany.in`.

Optional pinning: get the site's public-key hash
```bash
openssl s_client -connect pms.yourcompany.in:443 -servername pms.yourcompany.in </dev/null 2>/dev/null | openssl x509 -pubkey -noout | openssl pkey -pubin -outform der | openssl dgst -sha256 -binary | base64
```
and set `pmsPins=sha256/<that value>,sha256/<a backup key's value>`. Only pin if you'll manage key changes:
a wrong pin locks every installed app out until an update ships.

### 3. Create the upload key (once, and back it up)

```bash
keytool -genkeypair -v -keystore ~/sitepms-upload.jks -alias upload -keyalg RSA -keysize 4096 -validity 10000
```

Then create `android/keystore.properties` (it's git-ignored and must never be shared):
```
storeFile=/Users/you/sitepms-upload.jks
storePassword=...
keyAlias=upload
keyPassword=...
```
Keep the `.jks` file and its passwords in a password manager. Play App Signing holds the real app-signing
key, so a lost upload key can be reset through Play support, but that takes time.

### 4. Build and upload

```bash
cd android && ./gradlew bundleRelease
```
Upload `app/build/outputs/bundle/release/app-release.aab` in the Play Console (a one-time $25 developer
account). Before review, Play needs:
- a **privacy policy URL** (it can be a page on the site);
- the **Data safety** form: the app collects name, email, photos and work data; it's encrypted in transit;
  people can ask for deletion through their administrator;
- a **test account** for reviewers (a real, limited sign-in on the live site);
- **closed testing first**: new personal developer accounts must run a closed test with at least 12 testers
  for 14 days before production. Organisation accounts are exempt.

Bump `versionCode` in `app/build.gradle.kts` for every upload.
