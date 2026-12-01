# Personal Investment Dashboard – Proiectarea sistemului

**Autor:** Gurău Maxim

**Stare:** propunere pentru revizuire

**Cititori:** responsabil de produs și echipa de implementare

**Legături:** [API și model](../lab-5/README.md), [OpenAPI](../lab-5/openapi.json), [proiectarea Watchlist](FEATURE-DESIGN.md)

## 1. Problemă și scop

Investitorul individual are nevoie să consulte instrumente, prețuri și istoric și să urmărească o listă privată, înțelegând când datele sunt întârziate sau indisponibile. Promisiunea generală din laboratorul 1 este urmărirea investițiilor și a performanței; acest document detaliază partea de piață și Watchlist din laboratoarele 3–5, fără a pretinde că portofoliul privat a fost deja implementat.

Actorul uman direct este utilizatorul autentificat. Market Data Provider furnizează datele externe. Identitatea autentificată este externă; aplicația validează dovezile de identitate, fără a deveni furnizor de autentificare. Proprietarul produsului decide politica de actualitate, iar echipa tehnică o aplică.

Scop: Overview public, trending, Filter/Search, detalii Stocks, prețuri acceptate, istoric zilnic derivat și Watchlist privat. Non-obiective: tranzacționare, conectare la broker, recomandări automate, dețineri și P/L în această etapă, SSE, partajare publică. Limitări: furnizorul poate întârzia, refuza sau trimite date invalide; cache-ul poate dispărea complet; consistența Watchlist trebuie păstrată între instanțe.

## 2. Cerințe funcționale

### MUST

- Să afișeze Stocks, filtre, căutare și trending cu pagini limitate, inclusiv rezultate goale legitime.
- Să ofere detalii, preț și istoric zilnic pentru un instrument identificat stabil.
- Să păstreze timestamp-ul furnizorului și să afișeze acceptat/întârziat/indisponibil conform regulilor anterioare.
- Să salveze numai date de piață validate, păstrând ultima versiune acceptată dacă sincronizarea eșuează.
- Să limiteze citirile și modificările Watchlist la proprietarul autentificat.
- Să confirme o modificare numai după salvare durabilă și să permită citirea acesteia pe altă instanță.
- Să gestioneze explicit timeout, limitarea de rată și lipsa capacității de fallback.

### SHOULD

- Să încălzească limitat cheile populare înaintea deschiderii pieței și după recuperare.
- Să separe indicatorii pentru disponibilitatea aplicației, disponibilitatea datelor și actualitatea acestora.
- Să expună utilizatorului momentul sincronizării catalogului și ziua clasamentului trending.

Warmup se poate omite la presiune asupra sursei; consecința este mai mult trafic fallback, nu relaxarea actualității.

### MUST NOT

- Să reprezinte indisponibilitatea prin preț 0 sau printr-o listă goală falsă.
- Să permită alegerea proprietarului prin corpul cererii sau să partajeze Watchlist în Redis public.
- Să apeleze Market Data Provider pentru fiecare citire din browser.
- Să prezinte drept măsurate capacitățile didactice sau teste neexecutate.

## 3. Calitate și volum de lucru

| Măsură | Țintă | Condiție și limită |
|---|---|---|
| Latență de citire cap-la-cap | p95 maximum 2 s | Citiri corecte în perioade aglomerate, măsurate ca în laboratorul 2 |
| Latență Stock price | p95 maximum 500 ms | Separat de celelalte citiri |
| Disponibilitate Dashboard | 99,99% | 09:30–16:00 Eastern Time; aproximativ 52 s buget în 143 h/30 zile |
| Disponibilitate Dashboard | 99,9% | Restul celor 577 h; aproximativ 34,6 minute buget |
| Actualitate preț | <=15 min acceptat; >15 și <=30 min întârziat; >30 min indisponibil | Calcul din provider_ts la răspuns, inclusiv hit L1 |
| Catalog | <=24 h acceptat; >24 și <=48 h întârziat; >48 h indisponibil | Politică introdusă explicit în laboratorul 4 |
| Watchlist | Citire după scriere proprie confirmată | Citire autoritativă; fără altă modificare ulterioară care schimbă starea |
| Trafic stabil | 79,2 / 792 / 7.920 RPS | 300 / 3.000 / 30.000 utilizatori |
| Deschiderea pieței | 103 / 1.030 / 10.296 RPS | Total cu 10% marjă din laboratorul 2 |
| Dimensionare Stock price | 720 RPS | 600 × 1,20, ipoteza separată a laboratorului 4 |

La 250 RPS/instanță, `ceil(720/250)+1=4` instanțe pregătite; după una pierdută rămân 750 RPS. La 400 RPS/replică, două replici oferă 800 RPS publice; liderul nu este inclus. Pierderea unei replici lasă 400 RPS și necesită reducerea admiterii sau a treia replică dacă se cere menținerea celor 720 RPS și în acel caz.

Nu deduc din aceste valori capacitatea pentru toate citirile la 10.296 RPS. Search, History și agregarea trending au costuri diferite; necesită teste mixte și dimensionare înaintea acceptării. Stocarea brută anuală la 15 minute rămâne 5.251.755.600 bytes; replicile, indexurile, backup-ul și eventualele proiecții zilnice adaugă costuri neincluse.

O stare explicită de indisponibilitate are sensul de disponibilitate a interfeței din laboratorul 2, dar nu este numărată drept citire reușită a datelor. Se raportează separat ambele măsuri pentru a nu ascunde degradarea.

## 4. Arhitectură și surse autoritative

### System View

```mermaid
flowchart LR
    U["Utilizator autentificat"]
    D["Personal Investment Dashboard"]
    P["Market Data Provider"]
    I["Identitate externa"]
    U -->|"Citiri si Watchlist"| D
    D -->|"Sincronizare"| P
    P -->|"Date sau erori"| D
    I -->|"Dovada identitatii"| D
```

Nodul identității face explicită ipoteza de autentificare deja necesară, nu adaugă un produs de login. Verificarea token-ului nu presupune obligatoriu apel de rețea pentru fiecare cerere.

### Container View de ansamblu

```mermaid
flowchart LR
    U["Browser utilizator"]
    P["Market Data Provider"]
    subgraph SYS["Personal Investment Dashboard"]
        G["Gateway L7 redundant"]
        A["Dashboard Application x4 cu L1"]
        R["Redis public L2"]
        W["Watchlist Store autoritativ"]
        S["Sync Scheduler"]
        C["Market Data Collector"]
        L["Market Data Store lider"]
        D1["Replica citire 1"]
        D2["Replica citire 2"]
        G --> A
        A --> R
        A --> D1
        A --> D2
        A --> W
        S --> C
        C --> L
        L --> D1
        L --> D2
    end
    U --> G
    C --> P
    P --> C
```

Gateway folosește L7 round robin numai către instanțe pregătite. A reprezintă patru instanțe ale aceluiași container, nu patru responsabilități noi. Datele de piață se citesc din replici eligibile după L1 și Redis. Replica cu lag peste 5 s sau necunoscut este exclusă, conform laboratorului 4. Liderul primește scrieri validate și citiri stricte, fără fallback public nelimitat.

| Înregistrări | Ce stabilesc definitiv |
|---|---|
| STOCK și CATALOG_STATE | Instrumente cunoscute și ultima sincronizare completă a catalogului |
| LATEST_PRICE | Ultimul preț acceptat și provider_ts; nu prețul live garantat |
| PRICE_BAR | Faptele istorice la 15 minute din care se derivă zilele complete |
| SYNC_RUN | Starea și checkpoint-ul sincronizării recuperabile |
| WATCHLIST, WATCHLIST_ITEM | Proprietarul și apartenența confirmată la lista privată |
| L1, Redis | Numai copii temporare; nu decid succesul unei scrieri |

Redis fără persistență pe disc rămâne dispensabil. TTL-urile preț 2 s L1/10 s L2 și Search 5 s L1/60 s L2 nu se prelungesc la copiere. Rămân valabile warmup de cel mult 100 chei preț și 20 Search și bugetele fallback din laboratorul 4. Acest document nu adaugă un broker de mesaje pentru operații care nu au nevoie de el.

## 5. Parcursul utilizatorului și defectările

```mermaid
sequenceDiagram
    actor U as Utilizator
    participant D as Dashboard
    participant P as Market Data Provider
    Note over D,P: Sincronizarea are loc separat de citiri
    D->>P: Sincronizare periodica
    alt Date valide
        P-->>D: Date cu timestamp
        D->>D: Salveaza date acceptate
    else Timeout sau date invalide
        D->>D: Pastreaza ultima versiune acceptata
    end
    U->>D: Deschide trending si un Stock
    D-->>U: Detalii pret si istoric sau indisponibilitate
    U->>D: Adauga Stock in Watchlist
    alt Salvare durabila confirmata
        D-->>U: Adaugat sau deja prezent
        U->>D: Reciteste Watchlist
        D-->>U: Starea proprie confirmata
    else Rezultat neconfirmat
        D-->>U: Eroare sau rezultat necunoscut
    end
```

Punctul de succes al citirii este un răspuns cu date acceptabile și timestamp corect. Punctul de succes al adăugării este commit-ul durabil al apartenenței în Watchlist Store; răspunsul HTTP îl comunică, nu îl creează. Dacă răspunsul se pierde după commit, UI arată rezultat necunoscut și recitește lista.

| Defectare | Rezultat vizibil și recuperare |
|---|---|
| Furnizor inaccesibil | Prețul existent rămâne supus pragurilor 15/30 min; Collector reia limitat |
| Redis gol/oprit | Fallback limitat către replică; hit L1 valid poate continua |
| Replici ineligibile | Hit permis sau 503; nu transfer automat tot traficul pe lider |
| Watchlist Store indisponibil | Nu confirm modificarea; 503 sau rezultat necunoscut la timeout după trimitere |
| O instanță Dashboard cade | Alte trei pot păstra ținta didactică Stock price; cererea în curs poate eșua |
| Lider Market Data Store cade | Citirile pot continua temporar cu date permise; sincronizarea așteaptă recuperare/failover coordonat |

## 6. Două variante viabile și decizie

Compar variante care păstrează același API, aceleași date durabile și aceeași semantică; nu compar o soluție sigură cu una care încalcă deliberat cerințele.

| Criteriu | A. Dashboard modular și Collector separat | B. Market Read API și Watchlist API separate, Collector separat |
|---|---|---|
| Rezultat pentru utilizator | Un API logic, componente interne Market Read și Watchlist | Gateway prezintă același API, rutează către două servicii |
| Stare și acces | Store-uri separate logic; verificare identitate în aplicație | Aceleași store-uri, verificare identitate în fiecare serviciu |
| Dimensionare | 4 instanțe existente pentru ținta Stock price; mixul trebuie testat | Pool Market Read cu aceeași țintă și minimum 4 instanțe echivalente; pool Watchlist dimensionat separat prin test |
| Actualitate și cache | Contractele L1/Redis existente | Aceleași contracte în Market Read; Watchlist fără cache public |
| Disponibilitate | Mai puține deploy-uri; defectul procesului poate afecta ambele funcții | Izolare mai bună a deploy-urilor și resurselor, dar mai multe componente de operat |
| Cost | Operare și depanare mai simple | Gateway, două cicluri de lansare, propagarea identității și observabilitate distribuită |
| Condiție de validare | Test mixt și test de oprire | Aceleași teste plus rutare și compatibilitate între servicii |

**ADR-SYS-01 — propus:** aleg A, continuând arhitectura din laboratoarele 3–4. Motivul decisiv este că separarea suplimentară nu este susținută încă de o măsurătoare care să justifice costul operațional. Consecință negativă: Watchlist și citirile publice împart resursele și lansările; sunt necesare limite separate și monitorizare. B rămâne o alternativă viabilă dacă măsurătorile arată că izolarea și scalarea independentă sunt necesare. Niciuna nu garantează disponibilitatea lunară doar prin diagrama sa.

## 7. Pregătirea implementării și acceptarea

1. Revizuirea modelului/API și confirmarea politicii de date cu produsul.
2. Implementarea stocării și Collector-ului cu validare și checkpoint recuperabil.
3. Implementarea citirilor și agregării zilnice; teste pe zile complete, sesiuni scurte și goluri.
4. Implementarea Watchlist conform documentului de funcționalitate.
5. Activarea cache-ului și limitelor de fallback, apoi testarea pierderii cache-ului înainte de vârf.
6. Lansare limitată, urmărind latență, erori, date întârziate, lag și citiri DB; extindere numai după criterii acceptate.

Rollback-ul aplicației păstrează compatibilitatea contractului v1 și datele confirmate. Cache-ul se poate goli, dar în limita fallback-ului; datele private și progresul Collector nu se șterg pentru rollback.

Scenarii de acceptare planificate: 720 RPS cu cache gol și o instanță oprită; trafic mixt 1.030 RPS și separat 10.296 RPS după dimensionare; acces privat; preț la 900/901/1800/1801 s; restart Collector; indisponibilitate Redis și DB. **Neexecutate în acest laborator.**

## 8. Riscuri, întrebări și responsabili

Responsabilii sunt roluri propuse; în proiectul individual, Gurău Maxim pregătește dovezile tehnice și cere profesorului clarificările de domeniu.

| Tip și problemă | Efect | Responsabil | Acțiune următoare | Termen |
|---|---|---|---|---|
| Ipoteză: 250/400 RPS | Capacitate insuficientă în implementarea reală | Backend / Maxim | Test reprezentativ cu resursele din lab 4 | Înainte de acceptarea capacității |
| Risc: replicare asincronă | Pierderea unor scrieri de piață la failover | Platformă | Definire RPO/RTO și test failover, păstrând limitele de vârstă | Înainte de producție |
| Risc: stocare Watchlist unică | Scrierile private pot fi indisponibile | Platformă | Plan de replicare durabilă și backup fără pierderea confirmărilor | Înainte de lansare |
| Întrebare: calendar și volume furnizor | OHLCV zilnic/trending incorect | Integrare date | Confirmă bare necumulative, sesiuni scurte și corecții | Înainte de implementarea agregării |
| Întrebare: preț în afara programului | Regula de 30 min îl face indisponibil | Produs / profesor | Confirmă păstrarea regulii; orice excepție se documentează separat | Înainte de aprobarea designului |
| Risc: trafic mixt | Search/History consumă bugetul prețurilor | Backend | Testează mixul și ajustează resursele, nu cifrele istorice | Înainte de acceptare |
| Întrebare administrativă | Repository-ul existent nu este fork-ul cerut | Student / profesor | Confirmă organizarea predării și grupa | Înainte de prezentare |

## Surse

- [Cerințe din folderul oficial 06](https://github.com/metreniuk/system-design-labs/blob/main/labs/06-design-documents/README.md).
- [Lecția despre design documents, RFC și ADR](https://github.com/metreniuk/system-design-labs/blob/main/lectures/lecture-10-engineering-design-documents-rfcs-and-adrs.md).
- Laboratoarele personale [2](../../laborator2/README.md), [3](../../laborator3/README.md), [4](../../laborator4/README.md) și [5](../lab-5/README.md).
