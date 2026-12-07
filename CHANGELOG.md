# Változásnapló

A verziószámozás [SemVer](https://semver.org/lang/hu/) szerint: MAJOR.MINOR.PATCH.
Minden kiadás git-címkét kap (`v1.1.0` stb.).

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
