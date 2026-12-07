# Reddit archív CSV-export (Arctic Shift + PullPush)

Egy Reddit-felhasználó **nyilvános, archivált** posztjait és kommentjeit gyűjti ki ugyanazokból az
archívumokból, amelyeket a rosint.dev is használ (Arctic Shift, PullPush), majd előnézetet mutat és
CSV-be exportál. A rosint.dev HTML-oldalát nem scrape-eli: közvetlenül a nyilvános API-kat hívja egy
szerveroldali proxyn keresztül.

- Next.js (App Router) + TypeScript + Tailwind CSS
- Nincs adatbázis, nincs felhasználói fiók, nincs szerveroldali tárolás, nem kell API-kulcs
- Két lekérési mód: **közvetlenül a böngészőből** (alapértelmezett; mindkét API engedélyezi a CORS-t)
  vagy **szerveroldali proxyn** (`/api/fetch`) keresztül — ugyanazzal a gyűjtőkóddal, automatikus tartalékkal
- Élő példány: <https://rosint-export.vercel.app>

> **Csak nyilvános, archivált Reddit-adatok; használd etikusan és a Reddit/API feltételeknek megfelelően.**
> Ne használd zaklatásra, doxxolásra vagy megbélyegzésre.

---

## Gyors indítás

Kell hozzá: Node.js 20.9 vagy újabb.

```bash
npm install
npm run dev
# → http://localhost:3000
```

Egyéb parancsok:

```bash
npm test           # egységtesztek (vitest): CSV, normalizálás, validálás, retry, lapozás/fallback
npm run typecheck  # TypeScript-ellenőrzés
npm run build && npm start   # production build helyben
```

## Használat

1. Írd be a felhasználónevet (`spez`, `u/spez` vagy `/u/spez` is jó).
2. Jelöld be, hogy posztok és/vagy kommentek kellenek.
3. Opcionálisan a **Szűrők és beállítások** alatt: dátumtól/dátumig (UTC, a záró nap egésze benne van),
   max. elemszám **típusonként** (alapból 1000, legfeljebb 5000), subreddit, kulcsszó, gyűjtési irány
   (legújabbaktól visszafelé / legrégebbiektől előre).
4. **Fetch** → élő progress; az **Abort** gombbal bármikor leállíthatod (az addigi adatok megmaradnak).
5. **Export CSV** → letöltés a böngészőben. Részleges adatnál is letölthető, figyelmeztetéssel.

### CSV

- Oszlopok: `id, type, author, subreddit, created_utc, title, body, url, permalink, score, parent_id, source_api, retrieved_at`
- UTF-8 BOM az elején (az Excel így helyesen mutatja az ékezeteket), CRLF sorvégek, RFC 4180 escaping
  (idézőjel, elválasztó, sortörés).
- Fájlnév: `rosint_{username}_{YYYYMMDD_HHmm}.csv` (helyi idő).
- **Elválasztó:** alapból vessző. A magyar területi beállítású Excel dupla kattintásra pontosvesszőt vár,
  ezért a felületen átállítható `;`-re. (LibreOffice importáláskor rákérdez, ott mindkettő jó.)
- **Egy elem = egy sor (Excel-barát)** (alapból be): a szövegben lévő sortörések szóközzé alakulnak.
  Enélkül az Excel minden sortörést tartalmazó cellát automatikusan tördel, és a keskeny oszlopban
  több tucat sor magasra nyújtja a sort. Ugyanez a mód a 32 000 karakternél hosszabb cellákat
  `…[csonkolva]` jelöléssel levágja (az Excel cellánként legfeljebb 32 767 karaktert kezel). Ha az eredeti
  bekezdéstagolás kell (pl. Pythonhoz/pandashoz), kapcsold ki: ekkor a sortörések szabályosan, idézőjelek
  között maradnak.
- **Excel-képletvédelem** (alapból be): a `=`, `+`, `-`, `@` karakterrel kezdődő szöveges cellák elé `'`
  kerül, hogy az Excel ne futtassa képletként. Ha nyers adat kell (pl. Pythonhoz), kapcsold ki.
- `created_utc` és `retrieved_at` ISO 8601, UTC. Törölt tartalomnál a `body` értéke `[deleted]` vagy
  `[removed]`; link-posztoknál a `body` üres.

---

## Fájlstruktúra

```
rosint-export/
├── app/
│   ├── api/fetch/route.ts     # GET /api/fetch — szerveroldali proxy (JSON vagy NDJSON stream)
│   ├── globals.css            # Tailwind + néhány közös komponensosztály
│   ├── layout.tsx
│   └── page.tsx               # a felület összerakása
├── components/
│   ├── Disclaimer.tsx         # etikai figyelmeztetés
│   ├── ExportBar.tsx          # CSV-export (elválasztó, képletvédelem, részleges-figyelmeztetés)
│   ├── FetchForm.tsx          # űrlap + kliensoldali validálás, Fetch/Abort
│   ├── ResultsTable.tsx       # előnézet: táblázat asztalin, kártyák mobilon, lapozással
│   └── StatusPanel.tsx        # progress, nincs találat, API-hiba, rate limit, részleges adat
├── hooks/
│   └── useRedditFetch.ts      # stream olvasása, deduplikálás, Abort, automatikus folytatás
├── lib/
│   ├── collector.ts           # lapozás, deduplikálás, fallback, időkeret — a gyűjtés magja
│   ├── config.ts              # végpontok, paraméternevek, időzítések (env-ből felülírható)
│   ├── csv.ts                 # CSV-generálás és letöltés (kliensoldali)
│   ├── cursor.ts              # folytatási kurzor kódolása/ellenőrzése
│   ├── http.ts                # timeout, exponenciális retry, Retry-After / X-RateLimit-Reset
│   ├── limits.ts              # közös korlátok és regexek
│   ├── normalize.ts           # a két API válaszának egységes sémára alakítása
│   ├── sources.ts             # URL-építés és válasz-kibontás forrásonként
│   ├── types.ts               # közös típusok
│   └── validation.ts          # bemenet-ellenőrzés (400-as hibák)
├── tests/                     # vitest egységtesztek (hamis API-val)
├── .env.example
├── next.config.ts
├── package.json
├── postcss.config.mjs
├── tsconfig.json
└── vitest.config.ts
```

---

## API: `GET /api/fetch`

| Paraméter | Leírás |
|---|---|
| `username` | kötelező; 3–20 karakter, betű/szám/`_`/`-` (a `u/` előtag levágva) |
| `includePosts`, `includeComments` | `1`/`0` (alapból mindkettő `1`; legalább egy kell) |
| `after`, `before` | `YYYY-MM-DD` (UTC) vagy epoch mp. A `before` dátumnál a nap vége a határ. |
| `maxItems` | típusonkénti maximum; alapból 1000, a `MAX_ITEMS_LIMIT`-re (5000) vágva |
| `subreddit` | opcionális (`r/` előtag levágva) |
| `keyword` | opcionális, max. 200 karakter |
| `order` | `newest` (alapértelmezett) vagy `oldest` — melyik végéről gyűjtsön a maxItems-ig |
| `cursor` | folytatás egy korábbi válasz `nextCursor` értékéből |
| `stream` | `1` → NDJSON stream (ezt használja a UI) |

Válaszok:

- **400** `{ "error": "...", "field": "username" }` — érvénytelen bemenet.
- **200** (JSON mód):
  `{ items, count, partial, message, warnings, nextCursor, sourcesUsed }`.
  Nincs találat esetén is 200, üres `items` tömbbel és üzenettel. Az `items` `created_utc` szerint növekvő.
  Ha a `nextCursor` nem `null`, a szerver időkerete elfogyott: hívd újra ugyanazokkal a paraméterekkel +
  `&cursor=<nextCursor>`.
- **200** (stream mód, `application/x-ndjson`): soronként egy esemény:
  `progress`, `items`, `warning`, `done` (összesítővel és esetleges `nextCursor`-ral), ritkán `error`.

Példák:

```bash
curl "http://localhost:3000/api/fetch?username=spez&includeComments=0&maxItems=200"
curl -N "http://localhost:3000/api/fetch?username=spez&maxItems=300&stream=1"
```

---

## Konfiguráció és testreszabás

Minden beállítás környezeti változó (`.env.local` helyben, Vercelen Project Settings → Environment
Variables). A teljes lista a `.env.example`-ben van; a legfontosabbak:

| Változó | Alapérték | Mire jó |
|---|---|---|
| `SOURCE_ORDER` | `arctic_shift,pullpush` | elsődleges forrás és fallback sorrendje |
| `ARCTIC_SHIFT_BASE_URL`, `..._POSTS_PATH`, `..._COMMENTS_PATH` | lásd `.env.example` | végpontok |
| `PULLPUSH_BASE_URL`, `..._POSTS_PATH`, `..._COMMENTS_PATH` | lásd `.env.example` | végpontok |
| `ARCTIC_SHIFT_PARAMS`, `PULLPUSH_PARAMS` | – | paraméternevek felülírása JSON-nal |
| `ARCTIC_SHIFT_EXTRA_PARAMS`, `PULLPUSH_EXTRA_PARAMS` | PullPush: `{"sort_type":"created_utc"}` | fix extra paraméterek |
| `REQUEST_DELAY_MS` | 750 | szünet két kérés között |
| `MAX_RETRIES` / `RETRY_BASE_MS` / `RETRY_MAX_MS` | 4 / 1000 / 20000 | exponenciális retry 429/5xx/timeout esetén |
| `REQUEST_TIMEOUT_MS` | 30000 | egy kérés timeoutja |
| `TIME_BUDGET_MS` | 50000 | egy `/api/fetch` hívás időkerete (utána `nextCursor`) |
| `KEYWORD_MODE` | `api` | `local`: a kulcsszót letöltés után szűrjük (lassabb, de mindig működik) |

### Paraméternevek leképezése

A `ParamMap` (lásd `lib/config.ts`) logikai nevei: `author`, `subreddit`, `after`, `before`, `limit`,
`sort`, `postKeyword`, `commentKeyword`. Alapértékek:

| Logikai | Arctic Shift | PullPush |
|---|---|---|
| limit | `limit` (max 100) | `size` (max 100) |
| sort | `sort` = `asc`/`desc` | `sort` = `asc`/`desc` (+ `sort_type=created_utc`) |
| postKeyword | `query` (cím + szöveg) | `q` |
| commentKeyword | `body` | `q` |

Ha egy API átnevez egy paramétert, csak a változót kell megadni, pl.:

```bash
PULLPUSH_PARAMS={"limit":"limit"}
ARCTIC_SHIFT_PARAMS={"postKeyword":""}   # üres string = ne küldje el (helyi szűrés lép életbe hiba esetén)
```

Új mező a CSV-ben: bővítsd a `RedditRecord` típust (`lib/types.ts`), a `normalizeItem`-et
(`lib/normalize.ts`) és a `CSV_COLUMNS` listát (`lib/csv.ts`). Új forrás: adj hozzá egy `SourceConfig`-ot a
`lib/config.ts`-ben és az azonosítót a `SourceApi` típushoz; ha a válasz nem `{ data: [...] }` alakú,
igazítsd az `extractRawItems`-t (`lib/sources.ts`).

### A dokumentáció ellenőrzése

A paramétereket 2026 decemberében ezekből ellenőriztem:

- Arctic Shift: <https://github.com/ArthurHeitmann/arctic_shift/blob/master/api/README.md>
- PullPush: <https://pullpush.io> (Documentation)

Ha valami nem működik, nézd meg a dokumentációt, majd próbáld ki közvetlenül:

```bash
curl "https://arctic-shift.photon-reddit.com/api/posts/search?author=spez&limit=5&sort=desc"
curl "https://arctic-shift.photon-reddit.com/api/comments/search?author=spez&limit=5&sort=desc&before=1700000000"
curl "https://api.pullpush.io/reddit/search/submission/?author=spez&size=5&sort=desc&sort_type=created_utc"
curl "https://api.pullpush.io/reddit/search/comment/?author=spez&size=5&sort=desc&before=1700000000"
```

Elvárás: `{"data":[...]}` válasz; az elemekben `id`, `created_utc`, `author`, `subreddit`, posztnál
`title`/`selftext`/`url`, kommentnél `body`/`parent_id`/`link_id`, és lehetőleg `permalink`. Ha a válasz
máshogy néz ki, a `lib/sources.ts` (kibontás) és a `lib/normalize.ts` (mezők) az a két hely, amit igazítani kell.

---

## Deploy Vercelre

1. Tedd fel a projektet GitHubra (vagy használd a `vercel` CLI-t).
2. Vercel → **Add New Project** → importáld a repót. A framework (Next.js) automatikusan felismerődik;
   nem kell build-beállítás.
3. Környezeti változó nem kötelező. Ha szeretnéd, add meg a `.env.example`-ből a szükségeseket.
4. Deploy.

CLI-vel:

```bash
npm i -g vercel
vercel        # preview
vercel --prod
```

Időkorlát: a route `maxDuration = 60` másodpercre van állítva, a gyűjtés pedig alapból 50 másodperc
után (`TIME_BUDGET_MS`) leáll egy `nextCursor`-ral, amivel a böngésző automatikusan folytatja. Így
5000 elemes lekérés is működik a Hobby csomag korlátai mellett. Ha nagyobb `maxDuration` is elérhető,
mindkét értéket megemelheted (a `TIME_BUDGET_MS` maradjon a `maxDuration` alatt).

---

## Fő döntések

- **Közvetlen mód az alapértelmezett, a proxy a tartalék (v1.2.0).** Az eredeti terv szerint csak a
  `/api/fetch` proxy hívta volna a külső API-kat, CORS miatt. Az éles teszt (2026-12) két dolgot mutatott:
  (1) mindkét API engedélyezi a böngészőből érkező CORS-kérést, (2) a PullPush a Vercel (felhőszolgáltatói)
  IP-címeiről érkező kéréseket HTTP 403-mal tiltja. Ezért a gyűjtés alapból a böngészőben fut — ugyanaz a
  `lib/collector.ts` kód, a felhasználó IP-címéről, időkorlát nélkül. Ha a legelső kérés hálózati hibát ad
  (pl. egy API visszavonná a CORS-engedélyt), a kliens azonnal a szerveres módra vált. A mód az űrlapon kézzel
  is választható. A CSV mindkét módban a böngészőben készül; a szerver semmit nem tárol.
- **NDJSON stream.** Élő progress, menet közben bővülő előnézet, és az Abort a szerveroldali külső
  kéréseket is leállítja (a `request.signal` továbbítva van).
- **Időkeret + folytatási kurzor.** A hosszú gyűjtés több rövid hívásra bomlik; a kurzor csak lapozási
  állapotot tartalmaz, adatot nem.
- **Időalapú lapozás ±1 mp átfedéssel.** Mindkét API csak `after`/`before`/`sort`-ot támogat lapozásra.
  `newest` módban a következő oldal `before = legrégebbi + 1`, `oldest` módban `after = legújabb − 1`;
  az átfedésből jövő duplikátumokat id alapján szűri. Ha egy oldal csak ismert elemet hoz, a határ
  szigorúan továbblép (végtelen ciklus ellen).
- **Fallback oldalanként.** Ha az aktuális forrás a retry-ok után is hibázik, ugyanattól a ponttól a
  másik forrás folytat. Ha az elsődleges forrás első oldala üres, a másikat is megnézi (pl. az egyik
  archívumból hiányzó időszakok miatt). Ha mindkettő elbukik, az eredmény részleges, figyelmeztetéssel.
- **Kulcsszó.** Alapból az API-nak küldi; ha az API elutasítja (az Arctic Shift a nagyon aktív
  felhasználóknál nem támogatja a szövegkeresést), automatikusan helyi szűrésre vált.
- **Helyi utószűrés.** A dátumtartományt és a subredditet a válasz után is ellenőrzi, ha egy API
  figyelmen kívül hagyna egy paramétert.
- **maxItems típusonként.** Így a posztok nem „eszik meg” a kommentek keretét; a felületen így is szerepel.

## Verziókezelés

A projekt git-repó; a kiadások címkét kapnak (`git tag` → `v1.0.0`, `v1.1.0`, …), a változások a
`CHANGELOG.md`-ben vannak. Új kiadásnál:

```bash
# 1. változtatások után
npm test && npm run build
# 2. verzió emelése (package.json + commit + tag egyszerre)
npm version minor -m "v%s: <rövid leírás>"   # vagy: patch / major
# 3. bejegyzés a CHANGELOG.md-be (a commit előtt vagy után, külön commitban)
```

Feltöltés GitHubra (egyszeri beállítás):

```bash
git remote add origin https://github.com/<felhasznalo>/rosint-export.git
git push -u origin main --tags
```

Vercelnél a repó importálása után minden `main`-re pusholt commit automatikusan deployolódik, a többi
ág preview-t kap.

## Ismert korlátok

- **A PullPush a felhőszerverekről tiltja a kéréseket** (Vercelről HTTP 403). Szerveres módban ezért
  Vercelen gyakorlatilag csak az Arctic Shift működik; közvetlen módban mindkettő.
- **Arctic Shift rate limit 422-vel:** gyors egymásutáni kéréseknél `HTTP 422 "Timeout. Maybe slow down a bit"`
  választ ad; az app ezt rate limitként kezeli (várakozás + újrapróbálás).
- **Az archívumok nem teljesek.** Lehetnek hiányzó időszakok, késve bekerülő új tartalom, és eltérő
  score-értékek (az archiválás pillanatában rögzített érték). A törölt tartalom `[deleted]`/`[removed]`.
- **Rate limit.** Az Arctic Shift dinamikus limitet alkalmaz; 429-nél a `X-RateLimit-Reset`/`Retry-After`
  szerint vár. Ha a retry-ok elfogynak, a másik forrásra vált, végső esetben részleges eredményt ad.
- **Szövegkeresés.** Az Arctic Shiftnél a `body`/`title` keresés csak `author` vagy `subreddit` mellett
  működik, nagyon aktív felhasználóknál egyáltalán nem; ilyenkor a helyi szűrés lassabb (minden elemet le kell tölteni).
- **Azonos másodperc.** Ha egy felhasználónak egyetlen másodpercben több elem van, mint egy oldal (100),
  a többlet kimaradhat. Ez valós felhasználóknál gyakorlatilag nem fordul elő.
- **Lapozási korlát:** típusonként legfeljebb `MAX_SCAN_PAGES` (200) oldal.
- **Dátumok UTC-ben** értendők (a szűrőknél és a CSV-ben is).
- Ez nem hivatalos Reddit-eszköz, és nem kapcsolódik a rosint.dev-hez; a felhasználási feltételek
  betartása a felhasználó felelőssége.
