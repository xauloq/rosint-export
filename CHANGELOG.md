# Változásnapló

A verziószámozás [SemVer](https://semver.org/lang/hu/) szerint: MAJOR.MINOR.PATCH.
Minden kiadás git-címkét kap (`v1.1.0` stb.).

## [1.2.0] — 2026-12-07

Az első éles teszt (Vercel, valódi Arctic Shift és PullPush) alapján.

### Javítva
- Az Arctic Shift a túl gyakori kérést `HTTP 422 "Timeout. Maybe slow down a bit"` válasszal jelzi; ezt
  korábban végleges hibának vettük. Most rate limitként kezeljük: várakozás, majd újrapróbálás.
- A PullPush a Vercel szerveréről érkező kéréseket HTTP 403-mal tiltja, ezért élesben csak az Arctic Shift
  volt elérhető, és ha az épp rate limitelt, nem jött adat.

### Hozzáadva
- **Közvetlen lekérési mód (alapértelmezett):** a gyűjtés a böngészőben fut, és közvetlenül hívja az
  API-kat (mindkettő engedélyezi a CORS-t). A kérések a felhasználó gépéről mennek, így a PullPush is
  működik, és nincs szerveroldali időkorlát.
- Automatikus tartalék: ha a böngészőből egyik API sem érhető el, azonnal a szerveroldali proxyra vált.
- „Lekérés módja” választó az űrlapon; az állapotsor mutatja a ténylegesen használt módot.
- Böngészős módban nem küldünk egyedi User-Agent fejlécet.

## [1.1.0] — 2026-12-07

### Javítva
- Excelben a többsoros kommentek/posztok cellái automatikusan tördelődtek, és a sorok több tucat sor
  magasra nyúltak. Az új, alapból bekapcsolt **„Egy elem = egy sor (Excel-barát)”** opció a sortöréseket
  szóközzé alakítja, így minden elem egyetlen, normál magasságú sor lesz.

### Hozzáadva
- Excel-barát módban a 32 000 karakternél hosszabb cellák `…[csonkolva]` jelöléssel levágódnak
  (az Excel cellakorlátja 32 767 karakter).
- Git-verziókezelés, `CHANGELOG.md`.

## [1.0.0] — 2026-12-07

### Hozzáadva
- Első kiadás: Next.js app az Arctic Shift és PullPush archívumokból történő gyűjtéshez, lapozással,
  deduplikálással, fallbackkel, rate-limit kezeléssel, NDJSON streammel, Aborttal és CSV-exporttal.
