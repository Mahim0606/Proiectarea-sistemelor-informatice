# Laboratorul 5 – Modelul datelor și contractul API

**Student: Gurău Maxim**

**Produs: Personal Investment Dashboard**

## 1. Scop, continuitate și livrabile

Definesc modelul logic înaintea endpoint-urilor, apoi generez OpenAPI din rutele și modelele din cod. Acopăr Overview public, trending Stocks, Filter, Search, detalii, preț, istoric zilnic și Watchlist privat. Deținerile, ordinele, profitul/pierderea, SSE, autentificarea ca produs și partajarea publică sunt în afara acestui laborator. Funcționalitățile de portofoliu din laboratorul 1 nu sunt eliminate din produs, ci excluse din această implementare de contract conform enunțului 5.

Păstrez din [laboratorul 2](../../laborator2/README.md): 6.970 instrumente Nasdaq și NYSE, date istorice la 15 minute, 26 puncte/zi normală și 252 zile de tranzacționare, 45.667.440 înregistrări și 5.251.755.600 bytes brute estimate. Istoricul zilnic cerut acum este o **proiecție derivată**, nu înlocuiește retenția și granularitatea stocate. Fiecare zi se grupează în fusul America/New_York: open din prima bară, high maxim, low minim, close din ultima, volume suma volumelor necumulative. O zi incompletă nu este publicată ca zi completă; sesiunile scurte necesită calendarul bursei, nu exact 26 bare.

Preț: până la 900 s inclusiv acceptat, peste 900 până la 1800 s inclusiv întârziat, peste 1800 s indisponibil. Ora furnizorului este obligatorie dacă există o observație. Datele lipsă nu devin preț 0. p95 pentru preț rămâne maximum 500 ms, pentru celelalte citiri maximum 2 s. Disponibilitatea rămâne 99,99% în orele de tranzacționare și 99,9% în rest. Arhitectura și capacitățile din [laboratorul 4](../../laborator4/README.md) rămân: 720 RPS de preț la 3.000 utilizatori, 4 instanțe Dashboard, lider și 2 replici de citire, L1/Redis, fără dependență de hit rate la dimensionare.

Livrabile:

- Acest README este soluția completă conform regulilor de prezentare.
- [SOLUTION.md](SOLUTION.md) indică această soluție, păstrând și numele solicitat în enunțul 5.
- [app.mjs](app.mjs): rute, modele, validare, autentificare injectabilă și exemple.
- [openapi.json](openapi.json): contract generat, nu editat manual.
- [package.json](package.json), package-lock.json: dependențe și versiuni rezolvate.
- [contract.test.mjs](contract.test.mjs): verificări de contract și validare.
- [VERIFICARE.md](VERIFICARE.md): rezultate reale și verificarea în vizualizator.

## 2. Model logic și apartenența datelor

Datele de piață sunt comune utilizatorilor autentificați; Watchlist aparține exclusiv subiectului identificat de token. `EXTERNAL_IDENTITY` din diagramă este un concept extern, **nu un tabel User local**. Nu creez endpoint-uri de login și nu accept ownerId de la client.

```mermaid
erDiagram
    EXTERNAL_IDENTITY ||--o| WATCHLIST : owns
    WATCHLIST ||--o{ WATCHLIST_ITEM : contains
    STOCK ||--o{ WATCHLIST_ITEM : identifies
    STOCK ||--o| LATEST_PRICE : has
    STOCK ||--o{ PRICE_BAR : has
    SYNC_RUN ||--o{ LATEST_PRICE : accepts
    SYNC_RUN ||--o{ PRICE_BAR : accepts
    SYNC_RUN ||--o| CATALOG_STATE : completes
```

O identitate are cel mult o listă, creată durabil la prima citire/modificare dacă lipsește; lipsa elementelor este o listă goală. Fiecare element leagă exact o listă de un instrument. Un instrument poate avea zero prețuri recente și zero bare. Market Data Store deține STOCK, LATEST_PRICE, PRICE_BAR, SYNC_RUN și CATALOG_STATE; Watchlist Store deține WATCHLIST și WATCHLIST_ITEM. Identitățile stock_id sunt aceleași în ambele stocări, fără a presupune o tranzacție distribuită.

### Dicționar de câmpuri

Câmpurile stocate folosesc snake_case. Câmpurile obligatorii lipsă fac înregistrarea invalidă; o valoare necunoscută nu este înlocuită automat cu 0 sau șir gol. Datele temporale sunt UTC, cu excepția zilei de tranzacționare derivate. Identitățile sunt opace, stabile și nu se reciclează pentru alt instrument.

| Entitate și scop | Câmp | Sens și exemplu | Regula pentru lipsă |
|---|---|---|---|
| STOCK, instrument de referință | stock_id | Identitate stabilă, `stk_aapl` | Interzisă |
| STOCK | symbol | Simbol curent, `AAPL` | Interzisă |
| STOCK | name | Emitent, `Apple Inc.` | Interzisă |
| STOCK | exchange | `NASDAQ` sau `NYSE` | Interzisă |
| STOCK | currency | Monedă de cotare, `USD` | Interzisă |
| STOCK | instrument_type | `common_stock` în v1 | Interzisă |
| STOCK | active | Poate fi adăugat acum, `true` | Interzisă; nu se presupune true |
| LATEST_PRICE, ultima valoare acceptată | stock_id | Instrument, `stk_aapl`; identitatea observației curente | Interzisă |
| LATEST_PRICE | price | Valoare zecimală, `220.15` | Dacă nu există observație, nu există înregistrare |
| LATEST_PRICE | provider_ts | Ora observației, `2026-12-01T14:15:00Z` | Interzisă |
| LATEST_PRICE | sync_run_id | Proveniență, `sync_prices_001` | Interzisă |
| PRICE_BAR, OHLCV la 15 minute | stock_id | `stk_aapl` | Interzisă |
| PRICE_BAR | interval_start | Începutul intervalului UTC, `2026-11-30T14:30:00Z`; împreună cu stock_id identifică bara | Interzisă |
| PRICE_BAR | open | Primul preț al intervalului, `219.80` | Interzisă |
| PRICE_BAR | high | Maxim, `220.40` | Interzisă |
| PRICE_BAR | low | Minim, `219.75` | Interzisă |
| PRICE_BAR | close | Ultimul preț, `220.15` | Interzisă |
| PRICE_BAR | volume | Număr de acțiuni în interval, `148250` | Interzisă; 0 este valid doar dacă sursa îl raportează |
| PRICE_BAR | provider_ts | Ora sursei pentru bara acceptată, `2026-11-30T14:45:00Z` | Interzisă |
| PRICE_BAR | sync_run_id | Proveniență, `sync_bars_001` | Interzisă |
| SYNC_RUN, progres intern recuperabil | sync_run_id | Identitatea rulării, `sync_prices_001` | Interzisă |
| SYNC_RUN | dataset | `catalog`, `prices` sau `bars` | Interzisă |
| SYNC_RUN | status | `running`, `completed` sau `failed` | Interzisă |
| SYNC_RUN | started_at | Început, `2026-12-01T14:29:00Z` | Interzisă |
| SYNC_RUN | finished_at | Finalizare, `2026-12-01T14:30:00Z` | null cât timp rulează |
| SYNC_RUN | checkpoint | Ultima pagină acceptată durabil, `page_12` | null înaintea primei pagini |
| SYNC_RUN | error_code | Cod controlat, `provider_timeout` | null când nu există eroare |
| CATALOG_STATE, ultima sincronizare completă | catalog_id | Identitate unică logică, `us_equities` | Interzisă |
| CATALOG_STATE | sync_run_id | Rularea completă acceptată, `sync_catalog_001` | Lipsa întregii înregistrări indică indisponibilitate |
| CATALOG_STATE | synced_at | `2026-12-01T12:00:00Z` | Interzisă |
| WATCHLIST, lista privată | watchlist_id | Identitatea listei, `wl_demo` | Interzisă |
| WATCHLIST | owner_subject | Subiectul extern validat, `idp:subject123` | Interzisă; nu se trimite în API |
| WATCHLIST | created_at | Ora creării confirmate, `2026-12-01T10:00:00Z` | Interzisă |
| WATCHLIST_ITEM, apartenență la listă | watchlist_id | Lista, `wl_demo` | Interzisă |
| WATCHLIST_ITEM | stock_id | Instrumentul, `stk_aapl`; perechea cu watchlist_id identifică elementul | Interzisă |
| WATCHLIST_ITEM | added_at | Ora primei adăugări confirmate, `2026-12-01T14:30:00Z` | Interzisă |

Reguli logice: un singur element per pereche listă–instrument; un singur Watchlist per proprietar; preț nenegativ; low nu depășește open/close/high; high nu este sub open/close/low; timestamp din viitor respins. Un simbol se poate schimba fără schimbarea stock_id. O delistare setează active=false și nu șterge automat istoricul sau apartenența veche la Watchlist. Nu aleg în acest laborator tipuri SQL, indexuri sau constrângeri fizice.

Collector păstrează progresul numai după datele acceptate durabil. După restart reia de la checkpoint; aceeași bară nu devine două bare. O observație veche nu suprascrie un latest price mai nou. Catalogul și starea ultimei sincronizări complete se publică împreună. `provider_ts` nu este schimbat cu ora copierii în cache.

### Stocat versus derivat

| Valoare API | Sursă și regulă |
|---|---|
| stockId, instrumentType, providerTs, addedAt | Mapare explicită din stock_id, instrument_type, provider_ts, added_at |
| price și OHLC | Șiruri zecimale pentru evitarea rotunjirii binare; nu schimbă valorile din stocare |
| freshness | Derivat la fiecare răspuns din ceas și provider_ts; nu este coloană stocată |
| total, nextPage | Derivate după filtrare și înainte/după paginare din același snapshot al operației |
| OHLCV zilnic | Agregare a barelor acceptate din sesiunea completă, fără umplerea golurilor cu zero |
| Trending rank și volume | Rang după volumul agregat al ultimei sesiuni complete; nu înseamnă recomandare de investiție |
| cached_at | Metadată temporară de cache; nu dovadă a actualității sursei |

Trending include doar Stocks active cu zi completă: volum descrescător, apoi symbol, exchange și stock_id crescător pentru egalități. `asOf` este ziua comună a clasamentului, `computedAt` momentul construirii. Nu amestec în același clasament volume de zile diferite. O sesiune nouă incompletă nu înlocuiește ultima sesiune completă. Dacă nu există nicio sesiune completă validată, returnez 503; o sesiune validă fără rezultate eligibile produce 200 cu items gol.

## 3. Politici API comune

- Bază de exemplu: `https://api.dashboard.example`; nu este un serviciu public implementat. Versiunea majoră apare în cale, `/v1`.
- HTTPS și `Authorization: Bearer <access-token>` pentru toate operațiile. În producție se verifică semnătura, issuer, audience și expirarea prin furnizorul de identitate. Verificatorul implicit din demonstrație respinge toate token-urile; numai testele injectează o identitate fictivă.
- „Public” pentru datele de piață înseamnă partajabil între utilizatori, nu acces anonim. Proprietarul Watchlist-ului se extrage exclusiv din token la fiecare operație.
- `400` pentru intrări, corp JSON sau date calendaristice invalide; `401` pentru autentificare lipsă/invalidă; `404` pentru instrument necunoscut; `409` când o adăugare nouă vizează un instrument inactiv; `429` când cota apelantului este depășită; `503` când dependența/capacitatea nu permite finalizarea. `501` există numai în scheletul livrat pentru business neimplementat, nu este rezultatul final promis produsului.
- O singură structură de eroare: `{"error":{"code":"invalid_request","message":"Parametrii cererii sunt invalizi."}}`. Codul este stabil; textul se poate localiza. Nu expun stack trace, token sau datele altui utilizator.
- Rate limit propus: 120 cereri de citire/minut/identitate și 30 modificări Watchlist/minut/identitate, contorizate global între instanțe. Sunt limite noi de contract, nu capacități măsurate. Citirea o dată/secundă din laboratorul 2 rămâne posibilă. La `429`, clientul respectă `Retry-After` în secunde, aplică întârziere variabilă și limitează numărul reîncercărilor. Lipsa capacității globale DB este `503`, nu o penalizare fictivă a utilizatorului.
- Paginare prin `page` (implicit 1, 1–100) și `size` (implicit 20, 1–20), păstrând limitele Search din laboratorul 4. `nextPage=null` la final sau la limita paginii 100; dacă total depășește 2.000, UI cere restrângerea filtrului. Datele se pot schimba între pagini; aceasta nu este o promisiune de snapshot pe toată navigarea.
- Filtrarea se face înainte de paginare. Clientul păstrează aceiași parametri când cere nextPage. Răspunsurile private au `Cache-Control: private, no-store`. Cache-urile interne de piață rămân conforme laboratorului 4.
- Compatibil: câmp nou opțional în răspuns, dacă clientul ignoră câmpurile necunoscute. Incompatibil: redenumirea stockId sau schimbarea șirului price în număr; necesită `/v2` și perioadă de migrare. Serverul respinge câmpurile de intrare necunoscute.

### Legătura cu cache-ul din laboratorul 4

Parametrii camelCase din API se traduc înainte de construirea cheii: instrumentType în type, active=true în status=active; q este trim/lowercase și codificat. active=false trebuie să folosească o cheie distinctă status=inactive. Ordinea rămâne symbol_asc cu exchange drept departajare. Prețul folosește cheia pieței, simbolului curent și monedei. Schimbarea identității de simbol impune invalidarea vechii chei. Istoricul și trending nu primesc implicit un cache nou prin acest laborator.

## 4. Inventarul complet al endpoint-urilor

Toate cele opt operații necesită token valid. Câmpurile serverului nu sunt admise în cereri. Exemplele sunt în [openapi.json](openapi.json), generate din sursă; nu reprezintă răspunsuri observate de la o bază de date reală.

| Acțiune | Metodă și cale | Intrări și validare | Succes | Acces |
|---|---|---|---|---|
| Overview, Filter, Search | GET /v1/stocks | q opțional 2–64 caractere după trim/lowercase; exchange NASDAQ/NYSE opțional; instrumentType=common_stock; active implicit true; sort=symbol_asc; page, size | 200 StockList | Date comune |
| Trending | GET /v1/stocks/trending | page, size | 200 TrendingList | Date comune |
| Detalii | GET /v1/stocks/{stockId} | stockId conform `^stk_[a-z0-9]{1,32}$` | 200 Stock | Date comune, inclusiv instrument inactiv cunoscut |
| Preț | GET /v1/stocks/{stockId}/price | stockId | 200 Price | Date comune |
| Istoric zilnic | GET /v1/stocks/{stockId}/history | stockId; from și to obligatorii YYYY-MM-DD, from<=to, maximum 366 zile inclusiv, fără to în viitor; interval=1d; page, size | 200 History | Date comune |
| Citește Watchlist | GET /v1/me/watchlist | page, size | 200 Watchlist | Numai proprietarul derivat din token |
| Adaugă Stock | POST /v1/me/watchlist/items | Numai corpul `{"stockId":"stk_aapl"}` | 201 nou; 200 dacă exista | Numai lista proprie |
| Elimină Stock | DELETE /v1/me/watchlist/items/{stockId} | stockId, fără corp | 204 fără corp, inclusiv dacă elementul este deja absent | Numai lista proprie |

Toate operațiile pot produce 400/401/429/503 și 501 în schelet. Detalii, Price, History și POST pot produce 404; POST poate produce și 409. DELETE pentru o identitate sintactic validă care nu este în lista proprie returnează 204, fără a dezvălui dacă altcineva deține acel instrument. Nu există parametru watchlistId/ownerId care să permită alegerea listei altcuiva.

Listele Stocks se ordonează după symbol, exchange, stock_id crescător; Search verifică substring normalizat în name sau symbol. History se ordonează după zi crescător, limitat la retenția disponibilă; intervalul valid fără date produce listă goală. Watchlist se ordonează după added_at, stock_id crescător. Datele unei pagini și totalul se citesc coerent în acea operație.

### Exemple de reprezentări

Pagină filtrată: `GET /v1/stocks?q=app&exchange=NASDAQ&active=true&page=1&size=20`:

```json
{"items":[{"stockId":"stk_aapl","symbol":"AAPL","name":"Apple Inc.","exchange":"NASDAQ","currency":"USD","instrumentType":"common_stock","active":true}],"page":1,"size":20,"total":1,"nextPage":null,"catalogSyncedAt":"2026-12-01T12:00:00Z","freshness":"accepted"}
```

Rezultat gol pentru o căutare validă fără potriviri:

```json
{"items":[],"page":1,"size":20,"total":0,"nextPage":null,"catalogSyncedAt":"2026-12-01T12:00:00Z","freshness":"accepted"}
```

Catalogul păstrează regula laboratorului 4: până la 24 h inclusiv acceptat, peste 24 până la 48 h inclusiv întârziat; peste 48 h sau fără timestamp verificabil, 503. Nu returnez listă goală pentru o dependență defectă.

La ceasul de exemplu 14:30 UTC, prețul de la 14:10 este întârziat:

```json
{"stockId":"stk_aapl","price":"220.15","currency":"USD","providerTs":"2026-12-01T14:10:00Z","freshness":"delayed"}
```

Pentru un instrument cunoscut, o citire reușită a sursei care constată preț absent sau prea vechi produce 200 cu price=null, freshness=unavailable și providerTs cunoscut ori null. Dacă sursa nu poate fi citită și cache-ul nu este utilizabil, produc 503. Astfel separ lipsa datelor de defectarea infrastructurii.

```json
{"stockId":"stk_aapl","price":null,"currency":"USD","providerTs":null,"freshness":"unavailable"}
```

Adăugarea primește numai stockId. Răspunsul 201 include `Location: /v1/me/watchlist/items/stk_aapl` (identitatea resursei, nu promisiunea unui GET individual):

```json
{"stockId":"stk_aapl","addedAt":"2026-12-01T14:30:00Z"}
```

Repetarea adăugării unei apartenențe existente produce 200 cu același addedAt, inclusiv dacă instrumentul a devenit ulterior inactiv; o adăugare nouă a unui instrument inactiv produce 409. După confirmarea salvării, următorul GET pe orice instanță citește sursa autoritativă Watchlist, nu replica întârziată sau Redis. Ordinea operațiilor concurente este ordinea confirmată a tranzacțiilor, nu ordinea sosirii răspunsurilor în browser.

### Integrarea Collector

Scheduler și Collector sunt integrări server–server. Collector cere catalog, prețuri și bare de la furnizor cu secrete păstrate pe server, validează, scrie pe lider și actualizează progresul durabil. Nu expun `/collect`, `/redis` sau `/cache` clientului. Un GET din browser nu declanșează sincronizarea cu furnizorul.

## 5. Flux complet al clientului

În fiecare cerere se trimit `Authorization: Bearer <access-token>` și `Accept: application/json`. Token-ul este un substituent explicativ, nu un secret inclus în repository.

1. `GET https://api.dashboard.example/v1/stocks/trending?page=1&size=20` → 200 TrendingList: items include stk_aapl, rank=1, volume=148250, asOf=2026-11-30, computedAt=2026-12-01T12:00:00Z. UI afișează ziua clasamentului.
2. La selectare: `GET https://api.dashboard.example/v1/stocks/stk_aapl` → 200 Stock cu identitatea, numele, piața, moneda și active=true.
3. `GET https://api.dashboard.example/v1/stocks/stk_aapl/price` → 200 Price cu price="220.15", providerTs=2026-12-01T14:15:00Z, freshness=accepted la ceasul 14:30. UI recalculează prin răspunsurile serverului, nu inventează preț live.
4. `GET https://api.dashboard.example/v1/stocks/stk_aapl/history?from=2026-11-01&to=2026-11-30&interval=1d&page=1&size=20` → 200 History, bare zilnice; UI urmează nextPage pentru continuare. Pașii 2–4 pot fi paraleli după ce stockId este cunoscut.
5. La apăsarea „Adaugă”: `POST https://api.dashboard.example/v1/me/watchlist/items`, `Content-Type: application/json`, corp `{"stockId":"stk_aapl"}` → 201 și elementul confirmat. 200 înseamnă că era deja prezent.
6. `GET https://api.dashboard.example/v1/me/watchlist?page=1&size=20` → 200 Watchlist. Dacă sunt mai multe pagini, clientul le parcurge; nu presupune că elementul nou trebuie să fie pe prima pagină sortată crescător.

| Stare UI | Comportament |
|---|---|
| Încărcare | Indicator distinct pentru listă, preț, istoric; butonul de adăugare arată operație în curs |
| Succes | Date și timestamp; marcaj vizibil pentru întârziere; adăugare confirmată numai după 201/200 |
| Listă goală | „Nu există rezultate” sau „Watchlist gol”; fără eroare fictivă |
| 400 | Arată eroarea de parametri; nu repetă aceeași cerere automat |
| 401 | Solicită reautentificare |
| 404/409 | Instrument inexistent sau neeligibil; dezactivează adăugarea nouă |
| 429 | Așteaptă Retry-After și permite reîncercare limitată |
| 503/rețea | Arată indisponibilitate; un preț indisponibil nu este 0 |
| POST fără răspuns | Rezultat necunoscut; recitește lista, apoi repetă numai dacă utilizatorul încă dorește adăugarea și nu a inițiat între timp eliminarea |

Exemplele complete pentru Stock, TrendingList, Price, History și Watchlist se află și în OpenAPI. Fluxul este proiectat, nu un test end-to-end executat.

## 6. Generare și limitele implementării

Am folosit Fastify cu @fastify/swagger, un framework cu definiții de rută și JSON Schema, conform opțiunii deschise „precum FastAPI sau NestJS” din enunț. Sursa generează documentul; nu întrețin două contracte manual.

Din acest folder, cu Node.js minimum 20:

```sh
npm ci
npm run generate
npm test
npm start
```

Vizualizator: `http://127.0.0.1:8765/docs/`. Modificările de contract se fac în app.mjs, apoi se regenerează openapi.json. package-lock.json fixează versiunile instalate.

Sunt implementate generarea, validarea de structură/parametri, transformarea erorilor în 400 și interfața de autentificare care implicit respinge accesul. Rutele de business sunt **stub-uri 501**. Nu există DB, verificare JWT reală, rate limiter, agregare zilnică, cache, ownership implementat în stocare sau commit Watchlist. Testele de contract nu demonstrează aceste funcții și nici țintele de latență.

## 7. Cercetare și decizii

| Sursă | Întrebare și decizie confirmată |
|---|---|
| [Enunț laborator 5](https://github.com/metreniuk/system-design-labs/blob/main/labs/05-domain-data-model/README-ro.md) | Contract complet, istoric zilnic și OpenAPI din sursă; nu doar document textual |
| [Lecția 6](https://github.com/metreniuk/system-design-labs/blob/main/lectures/lecture-06-api-design-and-data-modeling.md) | Identitate externă, câmpuri stocate snake_case și API camelCase, 400 și paginare limitată |
| [Fastify Swagger](https://github.com/fastify/fastify-swagger) | Generarea contractului din schemele rutelor; înregistrarea pluginului înaintea rutelor |
| [Fastify Validation](https://fastify.dev/docs/latest/Reference/Validation-and-Serialization/) | Validarea JSON Schema și tratarea explicită a erorilor, fără acces DB în validatoarele de structură |

Demonstrația vizualizatorului și rezultatele verificării sunt în VERIFICARE.md. La prezentare se pot deschide sursele și regenera contractul live; nu afirm că studentul a făcut deja această prezentare.
