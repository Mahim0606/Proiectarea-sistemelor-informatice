# Laboratorul 4 – Read-Heavy Request Path

**Student: Gurău Maxim**  
**Sistem: Personal Investment Dashboard**

## 1. Scop și continuitate

Scalez traseul de citire definit în laboratorul 3, folosind cerințele de calitate din laboratorul 2 și principiile din lecția 5. Adaug distribuirea traficului, instanțe Dashboard, replici Market Data Store și două niveluri de cache pentru date publice. Cache-ul este o optimizare: dimensionarea presupune cache complet gol.

### Decizii păstrate din laboratoarele 1–3

| Aspect | Decizie păstrată |
|---|---|
| Produs | Urmărirea investițiilor introduse manual, a valorii și performanței portofoliului și a unui Watchlist |
| Excluderi | Fără tranzacționare, conectare automată la broker sau recomandări automate de cumpărare și vânzare |
| Limita arhitecturii analizate în laboratorul 3 | Utilizator autentificat, Dashboard Application, Market Data Collector, Sync Scheduler, Market Data Store, Watchlist Store; Market Data Provider rămâne extern |
| Citiri | Overview, Filter, Stock price, History, Watchlist, Search |
| Latență | p95 general de maximum 2 s; p95 Stock price de maximum 500 ms |
| Disponibilitate | 99,99% în intervalul 09:30–16:00 Eastern Time; 99,9% în restul timpului |
| Buget lunar din laboratorul 2 | Aproximativ 52 s în 143 ore de tranzacționare; 34,6 minute în celelalte 577 ore |
| Prețuri | Ora furnizorului obligatorie; vechime de maximum 15 minute acceptată, peste 15 până la 30 minute inclusiv marcată întârziată, peste 30 minute indisponibilă |
| Watchlist | Privat; modificare confirmată numai după salvare; următoarea citire a aceluiași utilizator reflectă modificarea |
| Instrumente | Aproximativ 6.970 Stocks active Nasdaq și NYSE; fără ETF-uri, fonduri, derivate, criptomonede și obligațiuni |
| Istoric | Puncte la 15 minute; 26 puncte pe Stock pe zi; 252 zile de tranzacționare |
| Stocare | 45.667.440 înregistrări istorice, 5.251.755.600 bytes, aproximativ 5,25 GB sau 4,89 GiB, fără indexuri, replicare și backup |
| Sincronizare | Collector validează și salvează datele; datele invalide nu înlocuiesc datele acceptate; citirea utilizatorului nu apelează furnizorul |

Nu modific funcționalitățile sau pragurile de mai sus. Laboratorul 3 detaliază citirile de piață și Watchlist, fără să detalieze stocarea portofoliului din laboratorul 1; nu presupun că portofoliul privat poate fi stocat în cache-ul public.

### Traficul moștenit

| Citire, RPS în regim stabil | 300 utilizatori | 3.000 utilizatori | 30.000 utilizatori |
|---|---:|---:|---:|
| Overview | 7 | 70 | 700 |
| Filter | 7,5 | 75 | 750 |
| Stock price | 60 | 600 | 6.000 |
| History | 0,2 | 2 | 20 |
| Watchlist | 3 | 30 | 300 |
| Search | 1,5 | 15 | 150 |
| Total | 79,2 | 792 | 7.920 |
| Deschiderea pieței, cu marja de 10% din laboratorul 2 | 103 | 1.030 | 10.296 |

**Schimbare de ipoteză cerută explicit în laboratorul 4:** pentru dimensionarea citirilor Stock price la 3.000 de utilizatori aplic 20% la 600 RPS. Nu înlocuiesc marja de 10% aplicată traficului total la deschiderea pieței în laboratorul 2 și nu aplic succesiv ambele marje.

## 2. Dimensionarea Dashboard Application

Ipotezele oficiale sunt 600 RPS Stock price și capacitate sigură de 250 RPS per instanță, cu ținta de latență respectată.

```text
Țintă Stock price = 600 × 1,20 = 720 RPS
Instanțe fără defectare = ceil(720 / 250) = 3
Condiție cu o instanță oprită: (N - 1) × 250 >= 720
N minim = ceil(720 / 250) + 1 = 4

Cu 4 instanțe pregătite: 4 × 250 = 1.000 RPS
După pierderea uneia: 3 × 250 = 750 RPS >= 720 RPS
Cu numai 3 inițial, după pierdere: 2 × 250 = 500 RPS < 720 RPS
Încărcare după pierdere, distribuită egal: 720 / 3 = 240 RPS per instanță
```

Sunt necesare **4 instanțe pregătite**, nu doar 4 procese pornite. Nu scad traficul folosind o rată de hit presupusă.

Păstrez resursele pe care enunțul le asociază testului din lecția 5:

| Parametru per instanță | Valoare |
|---|---:|
| CPU request | 500m |
| Memory request | 512Mi |
| CPU limit | 1 CPU |
| Memory limit | 1Gi |

Un HPA poate porni cu 4 instanțe, minimum 4, maximum 10 și țintă CPU 60% din request, conform exemplului lecției. 60% din 500m înseamnă 300m, nu 60% din limita de 1 CPU. Cele 4 instanțe cer cumulat 2 CPU și 2 GiB de memorie pentru planificare. Autoscalarea nu este instantanee și nu înlocuiește rezerva deja pregătită; un Pod nou contează numai după readiness. Distribuirea pe gazde diferite reduce riscul pierderii simultane.

Acest calcul demonstrează numai capacitatea didactică pentru **Stock price la 3.000 de utilizatori**. Nu demonstrează că 4 instanțe suportă toate cele 1.030 RPS de la deschiderea pieței sau ținta de 10.296 RPS pentru 30.000 de utilizatori: costurile celorlalte operații nu sunt furnizate. Este necesar un test mixt separat.

## 3. Distribuirea cererilor și starea aplicației

Aleg **L7 și round robin**. Distribuitorul inspectează cererile HTTP și trimite fiecare cerere către următoarea instanță eligibilă. Cererile Stock price au costuri similare, iar instanțele au aceleași resurse. Nu este necesară afinitatea după IP; utilizatorii pot împărți un IP și trebuie să poată continua pe altă instanță.

Limita principală: număr egal de cereri nu garantează încărcare egală. Un miss care ajunge la stocare costă mai mult decât un hit L1; History și Search pot avea alte costuri. L7 introduce și procesare HTTP și, de regulă, terminare TLS. Măsor latența și încărcarea fiecărei instanțe, nu doar numărul de cereri.

- Readiness decide dacă instanța primește cereri noi; instanțele în pornire sau defecte sunt excluse.
- La oprire planificată, instanța este scoasă din rutare și cererile în curs primesc timp limitat pentru finalizare.
- La crash, cererea în curs poate eșua. Un retry de citire este limitat de termenul total al cererii și de bugetul de acces la sursă.
- Liveness detectează un proces blocat; o cădere comună a Redis nu trebuie să declanșeze repornirea tuturor instanțelor.
- Distribuitorul este un rol logic; pentru țintele de disponibilitate trebuie implementat redundant sau printr-un serviciu disponibil redundant. Numărul de instanțe Dashboard nu elimină un distribuitor unic defectabil.

| Stare | Loc și comportament după pierderea unei instanțe |
|---|---|
| Prețuri acceptate, provider timestamp, referințe și istoric | Market Data Store durabil, separat de procesele Dashboard |
| Watchlist și proprietar | Watchlist Store durabil; citire din sursa autoritativă, fără replică întârziată sau cache public |
| Investiții private confirmate, dacă sunt implementate | Stocare durabilă separată de memoria procesului; detalierea ei rămâne în afara acestui traseu |
| Identitate | Fiecare instanță validează dovada de identitate; o sesiune necesară ulterior nu există exclusiv în RAM-ul unei instanțe sau în Redis-ul dispensabil |
| Secrete furnizor | Configurație securizată pe server, accesibilă Collector-ului, niciodată în browser sau în cache public |
| L1, rezultate intermediare, cerere în curs | Temporare; se pot pierde și reconstrui |

## 4. Dimensionarea Market Data Store

Liderul este rezervat scrierilor validate și citirilor care cer valoarea sa cea mai recentă. Nu îl număr în capacitatea citirilor publice obișnuite.

```text
Capacitate per replică de citire = 400 RPS Stock price
Replici necesare = ceil(720 / 400) = 2
Capacitate publică = 2 × 400 = 800 RPS
Încărcare egală = 720 / 2 = 360 RPS per replică
Topologie minimă aleasă = 1 lider + 2 replici de citire
```

Două replici acoperă cache-ul gol și pierderea unei instanțe Dashboard, cât timp ambele replici sunt eligibile. **Nu acoperă pierderea unei replici de date la 720 RPS:** rămân 400 RPS. Dacă se cere și această toleranță fără reducerea debitului, sunt necesare `ceil(720 / 400) + 1 = 3` replici de citire, plus liderul. Aceasta este o extensie, nu capacitate pretinsă pentru diagrama minimă.

### Replicare și actualitate

Aleg un singur lider și replicare asincronă: o replică pornește dintr-o copie consistentă la o poziție cunoscută a jurnalului, apoi aplică ordonat schimbările. Liderul confirmă după salvarea durabilă locală; confirmarea nu înseamnă că toate replicile au aplicat schimbarea. Se monitorizează poziția aplicată și întârzierea replicării. O replică nouă sau nerecuperată nu primește trafic până la sincronizare.

Ca regulă operațională nouă, scot din selecție replica cu lag peste 5 s sau cu lag necunoscut. Lag-ul nu se confundă cu întârzierea furnizorului de aproximativ 15 minute. La orice răspuns verific separat `provider_ts`. Dacă nicio replică nu este eligibilă, folosesc numai un cache încă valid sau afișez indisponibilitate; nu mut automat traficul public pe lider. Citirile stricte ale liderului au buget separat.

Collector păstrează ultima valoare acceptată la timeout, rate limit sau date invalide și nu lasă o actualizare întârziată să înlocuiască un preț cu timestamp mai nou. Întreruperea replicării poate face datele vechi: nu afirm că o copie izolată are ultima scriere. Pierderea liderului necesită failover coordonat și excluderea vechiului lider; replicarea asincronă poate pierde ultimele scrieri confirmate care nu au ajuns pe replici. Replicile nu înlocuiesc backup-ul. Acest laborator nu demonstrează atingerea disponibilității lunare sau un failover fără pierdere.

### Container View actualizat

Cele patru instanțe reprezintă același container logic Dashboard Application. Fiecare include componentele Identity and Access, Market Read și Watchlist din laboratorul 3, plus propriul L1. Selecția replicii este făcută de clientul de stocare al aplicației; nodul de rutare din diagramă reprezintă această responsabilitate, nu o nouă bază de date.

```mermaid
flowchart LR
    U["Utilizator autentificat"]
    P["Market Data Provider"]
    subgraph SYS["Personal Investment Dashboard"]
        LB["Distribuitor L7"]
        A1["Dashboard 1 si L1"]
        A2["Dashboard 2 si L1"]
        A3["Dashboard 3 si L1"]
        A4["Dashboard 4 si L1"]
        R["Redis L2"]
        Q["Selectie replica eligibila"]
        W["Watchlist Store"]
        S["Sync Scheduler"]
        C["Market Data Collector"]
        subgraph DB["Market Data Store"]
            L["Lider de scriere"]
            D1["Replica citire 1"]
            D2["Replica citire 2"]
        end
        LB --> A1
        LB --> A2
        LB --> A3
        LB --> A4
        A1 --> R
        A2 --> R
        A3 --> R
        A4 --> R
        A1 --> Q
        A2 --> Q
        A3 --> Q
        A4 --> Q
        Q --> D1
        Q --> D2
        A1 --> W
        A2 --> W
        A3 --> W
        A4 --> W
        S --> C
        C --> L
        L --> D1
        L --> D2
    end
    U --> LB
    C --> P
    P --> C
```

Legăturile aplicațiilor către Q sunt fallback după miss în L1 și Redis. W primește numai operații autorizate pentru proprietarul Watchlist-ului. Diagramarea nu creează o legătură Browser–Provider sau Redis–Provider. Citirile stricte, rare, pot folosi liderul printr-o rută separată care nu este folosită de cele două citiri publice desenate.

## 5. Reguli comune pentru cache

Aleg **cache-aside cu TTL simplu**, fără stale-while-revalidate. Ordinea este L1 local, Redis partajat, replică durabilă eligibilă. O intrare expirată este tratată ca miss. Învechirea prețului furnizorului este independentă de expirarea cache-ului.

Autentificarea și validarea intrărilor preced accesul la cache. Cache-ul comun conține numai informații de piață; nu conține identificatorul utilizatorului, cantități deținute, costuri de achiziție, câștiguri personale sau Watchlist. Overview personalizat nu este partajat.

`cached_at` reprezintă momentul citirii sursei durabile. Copierea din Redis în L1 păstrează acest câmp și timestamp-urile sursei. L1 nu prelungește expirarea L2: durata locală este minimul dintre TTL-ul local și timpul rămas până la limita absolută a intrării. Citirea unui hit nu reînnoiește TTL-ul. Verificarea aplicației folosește limitele absolute chiar dacă un SET întârziat ar lăsa cheia în Redis mai mult timp.

La timeout Redis folosesc un termen scurt, propus de 20 ms, apoi acces limitat la sursă; un circuit breaker evită repetarea timeout-ului pentru fiecare cerere. Eșecul SET nu anulează un rezultat durabil valid: se poate popula numai L1 și răspunde. Un JSON invalid este miss și se înregistrează eroarea. Nu pun în cache erori de rețea drept rezultate goale.

## 6. Cazul 1: Stock price public

Cache-ul elimină citirile repetate ale aceluiași preț din Market Data Store; L1 elimină și cererile repetate către Redis.

| Decizie | Contract |
|---|---|
| Cheie | `price:v1:NASDAQ:AAPL:USD`; include versiunea formatului, piața, simbolul și moneda |
| Parametri | Simbol și piață canonice validate; în acest traseu prețul este în moneda de cotare, fără conversie valutară |
| Valoare | exchange, symbol, currency, price, provider_ts și cached_at |
| Sursă | Ultimul preț acceptat și timestamp-ul furnizorului din Market Data Store |
| L1 | Maximum 2 s, fără depășirea limitei absolute de cache sau a limitei de 30 minute a prețului |
| Redis | EX 10; copia este utilizabilă numai dacă vârsta cached_at este sub 10 s |
| Preț acceptat | `0 <= now - provider_ts <= 900 s` |
| Preț întârziat | `900 s < now - provider_ts <= 1800 s`; afișez explicit „Date întârziate” și ora furnizorului |
| Preț indisponibil | Lipsă, invalid sau vechime peste 1800 s; afișez „Preț indisponibil”, niciodată 0 |
| Cache expirat | Nu îl servesc; citesc sursa în limita bugetului |
| Sursa indisponibilă | Un hit încă utilizabil poate fi servit; dacă nu există, „Preț indisponibil temporar” |

Un timestamp din viitor este respins ca invalid și investigat; ceasurile serverelor trebuie sincronizate. Starea acceptat/întârziat se recalculează la fiecare răspuns, inclusiv la hit L1. Un preț de 14 minute și 59 s nu rămâne etichetat acceptat după trecerea pragului de 15 minute. Regula din laboratorul 2 este păstrată și în afara orelor de piață; nu inventez o excepție pentru weekend.

```mermaid
sequenceDiagram
    actor U as Utilizator
    participant A as Dashboard
    participant M as L1
    participant R as Redis
    participant D as Replica eligibila
    U->>A: Cere pret
    A->>A: Autentifica si valideaza
    A->>M: Cauta cheia
    alt Hit L1 utilizabil
        M-->>A: Pret si timestampuri
    else Miss L1
        A->>R: GET cheia
        alt Hit Redis utilizabil
            R-->>A: Pret si timestampuri
            A->>M: Copiaza fara prelungirea expirarii
        else Miss Redis sau Redis indisponibil
            A->>A: Verifica bugetul sursei
            alt Capacitate disponibila
                A->>D: Citeste ultimul pret acceptat
                alt Sursa raspunde cu pret utilizabil
                    D-->>A: Pret si provider timestamp
                    A->>R: SET JSON EX 10
                    Note over A,R: Eroarea SET nu anuleaza citirea
                    A->>M: Pastreaza maximum 2 secunde
                else Sursa indisponibila sau pret inutilizabil
                    D-->>A: Eroare sau date neutilizabile
                    A-->>U: Pret indisponibil
                end
            else Buget epuizat
                A-->>U: Pret indisponibil temporar
            end
        end
    end
    opt Exista rezultat utilizabil
        A->>A: Recalculeaza vechimea furnizorului
        A-->>U: Pret cu ora si starea de actualitate
    end
```

## 7. Cazul 2: Search public în catalogul Stocks

Aleg Search, fără personalizare. Cache-ul elimină repetarea aceleiași căutări, filtrări, sortări și paginări a catalogului. Rezultatul conține simboluri și informații de referință, fără prețuri sau date private.

| Decizie | Contract |
|---|---|
| Cheie | `search:v1:q=app:exchange=NASDAQ:type=common_stock:status=active:sort=symbol_asc:page=1:size=20` |
| Intrări | Query normalizat, exchange, type, status, sortare, pagină și mărime; v1 fixează algoritmul și schema |
| Normalizare | Elimin spațiile de la capete, aplic litere mici și codificare percent pentru valorile din cheie; toate rezultatele se calculează cu aceleași reguli |
| Limite | Query 2–64 caractere, size 1–20, pagini 1–100; egalitățile la sortare se rezolvă prin exchange; schimbarea semanticii cere versiune nouă |
| Valoare | Lista publică, totalul, parametrii, catalog_synced_at și cached_at |
| Sursă | Datele de referință Stocks acceptate în Market Data Store |
| L1 | Maximum 5 s, fără depășirea limitei absolute L2 |
| Redis | EX 60; sub 60 s de la cached_at copia este utilizabilă, la 60 s devine miss |
| Învechire permisă | Nu servesc copia după expirare și nu folosesc refresh în fundal; în cele 60 s poate exista o schimbare mai nouă în sursă |
| Sursa indisponibilă | Hit valid: lista și momentul sincronizării catalogului; miss: „Căutare indisponibilă temporar” |

Laboratoarele anterioare nu stabilesc o limită pentru vârsta catalogului. Introduc explicit următoarea politică pentru această citire: afișez data sincronizării, marchez catalogul ca întârziat dacă au trecut peste 24 h, iar peste 48 h nu îl mai folosesc. Exact la 24 h este acceptat, exact la 48 h este întârziat. Acestea sunt limite propuse pentru catalog, nu modificări ale regulii de 15/30 minute pentru prețuri. Catalogul fără timestamp verificabil nu este utilizabil. Sincronizarea catalogului se planifică cel puțin zilnic; această frecvență trebuie validată ulterior cu furnizorul.

`catalog_synced_at` este momentul ultimei sincronizări complete acceptate, citit împreună cu rândurile într-un snapshot consistent. Nu îl actualizez pentru o sincronizare eșuată sau parțială. La adăugarea unui Stock verific din nou eligibilitatea în sursa autoritativă, deoarece lista din cache poate preceda o delistare. Un rezultat gol legitim se poate pune în cache; o eroare nu este o listă goală.

```mermaid
sequenceDiagram
    actor U as Utilizator
    participant A as Dashboard
    participant M as L1
    participant R as Redis
    participant D as Replica eligibila
    U->>A: Cauta app in NASDAQ
    A->>A: Autentifica si normalizeaza parametrii
    A->>M: Cauta cheia completa
    alt Hit L1 utilizabil
        M-->>A: Lista si timestampuri
    else Miss L1
        A->>R: GET cheia
        alt Hit Redis utilizabil
            R-->>A: Lista si timestampuri
            A->>M: Copiaza maximum 5 secunde
        else Miss Redis sau Redis indisponibil
            A->>A: Verifica bugetul Search
            alt Capacitate disponibila
                A->>D: Cauta in catalogul durabil
                alt Sursa raspunde cu date utilizabile
                    D-->>A: Lista si catalog synced at
                    A->>R: SET JSON EX 60
                    Note over A,R: Eroarea SET nu anuleaza citirea
                    A->>M: Pastreaza fara prelungirea expirarii
                else Sursa indisponibila sau catalog expirat
                    D-->>A: Eroare sau date neutilizabile
                    A-->>U: Cautare indisponibila temporar
                end
            else Buget epuizat
                A-->>U: Cautare indisponibila temporar
            end
        end
    end
    opt Exista rezultat utilizabil
        A->>A: Verifica varsta catalogului
        A-->>U: Lista cu momentul sincronizarii
    end
```

## 8. Cache gol, încărcare în avans și protejarea sursei

### Set limitat de chei

Înainte de 09:30 Eastern Time și după recuperare încălzesc numai cel mult **100 chei de preț** pentru simboluri populare și **20 chei Search** pentru combinații frecvente cu prima pagină. Popularitatea se determină din contoare agregate fără identificatori personali. Nu copiez Watchlist-uri și nu enumăr toate interogările posibile.

Prețurile se încălzesc aproape de vârf, de exemplu în ultimele 5 s, fiindcă TTL-ul este 10 s. Încălzirea mult mai devreme nu ar ajuta. Search poate fi încălzit în ultimul minut. Încălzesc Redis; L1 se umple la cererile fiecărei instanțe. Nu blochez readiness până la umplerea cache-ului.

### Bugete explicite

- Pentru Stock price, plafonul public cumulat al celor două replici este 800 citiri/s, maximum 400 pentru fiecare. Bugetul nu devine 800 per instanță Dashboard.
- Rezerv ținta de 720 citiri/s pentru cereri de preț. Încălzirea prețurilor folosește maximum 20 citiri/s, maximum 2 simultan, numai din capacitatea rămasă; 100 chei necesită minimum 5 s în condiții ideale. Oprirea încălzirii are prioritate față de respingerea cererilor utilizatorilor.
- Folosesc admitere la sursă cu maximum 40 citiri simultane per replică și așteptare maximum 50 ms. Aceste limite propuse reduc acumularea cererilor, dar necesită reglare prin măsurători; limita RPS singură nu limitează concurența.
- Deadline-ul propus pentru citirea DB Stock price este 300 ms, în interiorul țintei totale de 500 ms. Nu pretind că suma unor timeout-uri demonstrează p95.
- Search are un buget provizoriu global de maximum 20 citiri/s și 4 citiri simultane; warmup Search folosește maximum 2/s și o singură citire simultană din acest buget. Sunt valori de pornire pentru test, nu capacitate dedusă din cei 400 RPS de preț.
- Capacitatea de 400 RPS se referă numai la prețuri. Nu adun direct 20 căutări la 400 prețuri ca și cum ar avea cost identic. În sarcină mixtă, bugetele Search, History, Overview și Filter trebuie validate și resursele dimensionate; la presiune opresc warmup și reduc admiterea, înregistrând încălcările de serviciu.
- Admiterea se aplică în comun la intrarea fiecărei replici, prin controlul conexiunilor și al ritmului de interogare, independent de Redis. Dacă admiterea nu poate fi verificată, resping fallback-ul în loc să îl las nelimitat. Autoscalarea Dashboard nu multiplică bugetul DB.
- Cererile simultane pentru aceeași cheie sunt reunite local într-o singură citire în curs, cu așteptare limitată. Pot exista citiri duplicate între instanțe; limita globală le acoperă și nu depinde de un lock Redis disponibil.

Cu o singură replică eligibilă, bugetul scade la maximum 400 RPS de preț și warmup se oprește. Cu cache gol, cel puțin 320 din cele 720 cereri/s nu pot fi servite în acel scenariu. Nu folosesc liderul pentru a ascunde deficitul.

### Ce vede utilizatorul

| Situație | Rezultat |
|---|---|
| Warmup incomplet, buget DB disponibil | Citire normală din sursă și completarea cache-ului |
| L1 pierdut | Se verifică Redis, apoi sursa |
| Redis gol sau indisponibil | Fallback limitat; niciun apel nou către furnizor |
| Buget DB epuizat sau timeout | HTTP 503, mesaj explicit de indisponibilitate temporară și Retry-After; fără așteptare nelimitată |
| Sursa defectă, hit încă valid | Rezultat permis de contract, cu timestamp și eventual marcaj întârziat |
| Sursa defectă, niciun hit utilizabil | Indisponibilitate; nu prezint eroarea ca preț 0 sau rezultat Search gol |
| Furnizor defect | Collector păstrează datele acceptate; aplicația aplică în continuare limitele de vârstă |

Clienții folosesc retry limitat cu întârziere variabilă, nu reîncearcă în buclă. Un răspuns rapid de indisponibilitate nu demonstrează succesul citirii datelor. Păstrez definiția disponibilității Dashboard din laboratorul 2 și măsor suplimentar proporția de citiri valide cu date acceptabile și latența lor, pentru ca un volum mare de mesaje de indisponibilitate să nu ascundă problema.

## 9. Exemple Redis

**Stare: exemple de comenzi și rezultate așteptate, NEEXECUTATE.** În mediul de redactare nu au fost găsite redis-cli, redis-server sau Docker. Nu există un server Dashboard/Market Data Store pe care să fi rulat aceste scenarii. Valorile sunt date didactice, nu cotații actuale și nu rezultate măsurate.

Instalarea se face conform [ghidului Redis](https://redis.io/docs/latest/operate/oss_and_stack/install/install-redis/). Exemplele de mai jos se introduc în sesiunea interactivă `redis-cli`, ceea ce evită diferențele de escapare JSON dintre PowerShell și Bash. Se folosește o instanță locală de test izolată. DEL curăță numai cheia demonstrativă înaintea secvenței cerute GET–SET–GET–TTL.

### 9.1 Stock price

Exemplul presupune un ceas de test `2026-12-01T14:30:00Z` și o citire durabilă cu provider timestamp `14:15:00Z`: vechime exact 15 minute. La o rulare reală se folosesc timestamp-urile reale ale citirii și ale sursei, fără falsificarea provider_ts.

JSON stocat:

```json
{"exchange":"NASDAQ","symbol":"AAPL","currency":"USD","price":220.15,"provider_ts":"2026-12-01T14:15:00Z","cached_at":"2026-12-01T14:30:00Z"}
```

Transcriere ilustrativă, neexecutată:

```text
$ redis-cli
127.0.0.1:6379> PING
PONG
127.0.0.1:6379> DEL price:v1:NASDAQ:AAPL:USD
(integer) 0
127.0.0.1:6379> GET price:v1:NASDAQ:AAPL:USD
(nil)
```

Acum aplicația citește replica durabilă conform diagramei. Numai după o citire reușită și validarea prețului completează cache-ul:

```text
127.0.0.1:6379> SET price:v1:NASDAQ:AAPL:USD '{"exchange":"NASDAQ","symbol":"AAPL","currency":"USD","price":220.15,"provider_ts":"2026-12-01T14:15:00Z","cached_at":"2026-12-01T14:30:00Z"}' EX 10
OK
127.0.0.1:6379> GET price:v1:NASDAQ:AAPL:USD
"{\"exchange\":\"NASDAQ\",\"symbol\":\"AAPL\",\"currency\":\"USD\",\"price\":220.15,\"provider_ts\":\"2026-12-01T14:15:00Z\",\"cached_at\":\"2026-12-01T14:30:00Z\"}"
127.0.0.1:6379> TTL price:v1:NASDAQ:AAPL:USD
(integer) 9
```

9 este un exemplu de rezultat dacă a trecut aproximativ o secundă. Valoarea efectivă depinde de timpul scurs; după expirare TTL este -2 și GET întoarce nil. DEL poate întoarce 1 dacă cheia exista.

### 9.2 Search

JSON stocat, pentru un catalog didactic în care căutarea are un singur rezultat:

```json
{"query":"app","exchange":"NASDAQ","type":"common_stock","status":"active","sort":"symbol_asc","page":1,"size":20,"total":1,"items":[{"symbol":"AAPL","name":"Apple Inc.","exchange":"NASDAQ","currency":"USD","type":"common_stock","status":"active"}],"catalog_synced_at":"2026-12-01T12:00:00Z","cached_at":"2026-12-01T14:30:00Z"}
```

Transcriere ilustrativă, neexecutată:

```text
127.0.0.1:6379> DEL search:v1:q=app:exchange=NASDAQ:type=common_stock:status=active:sort=symbol_asc:page=1:size=20
(integer) 0
127.0.0.1:6379> GET search:v1:q=app:exchange=NASDAQ:type=common_stock:status=active:sort=symbol_asc:page=1:size=20
(nil)
```

Aplicația execută căutarea în catalogul durabil și citește timestamp-ul sincronizării în același snapshot, apoi completează Redis:

```text
127.0.0.1:6379> SET search:v1:q=app:exchange=NASDAQ:type=common_stock:status=active:sort=symbol_asc:page=1:size=20 '{"query":"app","exchange":"NASDAQ","type":"common_stock","status":"active","sort":"symbol_asc","page":1,"size":20,"total":1,"items":[{"symbol":"AAPL","name":"Apple Inc.","exchange":"NASDAQ","currency":"USD","type":"common_stock","status":"active"}],"catalog_synced_at":"2026-12-01T12:00:00Z","cached_at":"2026-12-01T14:30:00Z"}' EX 60
OK
127.0.0.1:6379> GET search:v1:q=app:exchange=NASDAQ:type=common_stock:status=active:sort=symbol_asc:page=1:size=20
"{\"query\":\"app\",\"exchange\":\"NASDAQ\",\"type\":\"common_stock\",\"status\":\"active\",\"sort\":\"symbol_asc\",\"page\":1,\"size\":20,\"total\":1,\"items\":[{\"symbol\":\"AAPL\",\"name\":\"Apple Inc.\",\"exchange\":\"NASDAQ\",\"currency\":\"USD\",\"type\":\"common_stock\",\"status\":\"active\"}],\"catalog_synced_at\":\"2026-12-01T12:00:00Z\",\"cached_at\":\"2026-12-01T14:30:00Z\"}"
127.0.0.1:6379> TTL search:v1:q=app:exchange=NASDAQ:type=common_stock:status=active:sort=symbol_asc:page=1:size=20
(integer) 59
```

59 este tot un rezultat așteptat orientativ. Nu este o măsurătoare.

### 9.3 De ce TTL nu dovedește actualitatea

TTL măsoară timpul rămas până la eliminarea cheii Redis. `cached_at` măsoară vârsta copiei, `provider_ts` vârsta prețului furnizorului, iar `catalog_synced_at` momentul sincronizării catalogului. Un preț copiat acum poate avea deja 25 minute și trebuie marcat întârziat, chiar dacă TTL este 10. Un preț mai vechi de 30 minute nu devine utilizabil prin SET cu un TTL nou.

### 9.4 Persistența Redis

Aleg **fără persistență pe disc**, deoarece toate intrările se reconstruiesc din Market Data Store. Configurație exemplificativă pentru instanța dedicată cache-ului:

```text
save ""
appendonly no
maxmemory 256mb
maxmemory-policy allkeys-lru
```

256 MB este o limită inițială propusă pentru cache, nu o estimare rezultată din test. L1 este limitat separat la 16 MiB per proces, cu evacuare LRU; aceste limite trebuie ajustate în raport cu memoria totală și obiectele reale. Redis poate evacua chei înainte de TTL. După restart se poate pierde întregul cache; reaplic regulile de miss, admitere și warmup limitat. RDB sau AOF ar putea recupera o parte din chei, dar nu ar face actuale timestamp-uri vechi și nu ar elimina necesitatea proiectării pentru cache gol. Redis nu este sursa durabilă a Watchlist-ului sau a prețurilor acceptate.

## 10. Verificări și plan de testare

Capacitățile 250 și 400 RPS sunt ipoteze ale enunțului, nu rezultate obținute de mine. Nu declar benchmark-uri sau teste Redis executate.

| Verificare | Criteriu | Stare |
|---|---|---|
| Calcule | 720 RPS, 4 instanțe, 2 replici; fără hit rate presupus | Verificate aritmetic |
| Validare locală automată | Cele două blocuri JSON și cele două valori SET se parsează; formulele de dimensionare și stocare trec verificările; blocurile Markdown sunt închise | Executată cu succes în Node.js |
| Continuitate | Praguri, trafic și stocare păstrate din laboratoarele 1–3 | Verificate prin compararea documentelor |
| Mermaid | O diagramă Container și două secvențe, fără HTML și fără etichete complexe | Sintaxă simplificată; randarea trebuie verificată înainte de predare |
| Redis Stock price și Search | PING, miss, SET EX, hit, TTL și expirare | Neexecutat; exemple așteptate în secțiunea 9 |
| 720 RPS și oprirea unei instanțe | 3 instanțe rămase, p95 Stock price maximum 500 ms, fără pierdere de stare | Neexecutat |
| Redis și L1 goale înainte de vârf | DB nu depășește 400 citiri de preț/s per replică; fără apeluri per cerere către Provider | Neexecutat |
| Timeout Redis și SET eșuat | Fallback limitat; un rezultat durabil valid rămâne returnabil | Neexecutat |
| Praguri preț | 900 s acceptat; 901 s întârziat; 1800 s întârziat; 1801 s indisponibil, inclusiv la hit L1 | Neexecutat |
| Copiere L2 în L1 | cached_at neschimbat; expirarea nu se prelungește | Neexecutat |
| Catalog | Praguri 24 h și 48 h, interogări distincte, paginare și sortare deterministe | Neexecutat |
| DB indisponibilă sau buget epuizat | Hit valid sau 503 explicit; fără preț 0 și fără listă goală falsă | Neexecutat |
| O replică oprită sau lag excesiv | Limită redusă, fără fallback public nelimitat pe lider | Neexecutat |
| Watchlist | Citire după scriere confirmată reflectă schimbarea și pe altă instanță; accesul altui utilizator respins | Neexecutat |
| Trafic mixt la deschidere | 1.030 RPS la 3.000 utilizatori și separat 10.296 RPS la 30.000, cu țintele laboratorului 2 | Neexecutat; necesită dimensionare și măsurare suplimentară |

La execuție se păstrează configurația, durata, distribuția cererilor, p95/p99, erorile, cererile respinse, hit rate L1/L2, citirile DB per replică, lag-ul replicării și vârsta datelor furnizorului. Rezultatele se adaugă ulterior ca observații reale. Un test de câteva minute nu dovedește singur disponibilitatea pe 30 de zile.

## 11. Concluzie

Pentru 600 RPS de preț, marja de 20% produce 720 RPS. Patru instanțe Dashboard păstrează 750 RPS după pierderea uneia. Un lider și două replici de citire oferă 800 RPS publice fără a conta liderul sau cache-ul. L1 și Redis reduc munca repetată pentru Stock price și Search, dar datele durabile, limitele de vârstă și fallback-ul controlat decid corectitudinea. Pierderea unei replici de date și sarcina mixtă rămân scenarii distincte, pentru care nu pretind capacitate demonstrată.

## Surse

- [Laboratorul 1 personal](https://github.com/Mahim0606/Proiectarea-sistemelor-informatice/blob/main/laborator1/README.md)
- [Laboratorul 2 personal](https://github.com/Mahim0606/Proiectarea-sistemelor-informatice/blob/main/laborator2/README.md)
- [Laboratorul 3 personal](https://github.com/Mahim0606/Proiectarea-sistemelor-informatice/blob/main/laborator3/README.md)
- [Cerințele oficiale ale laboratorului 4](https://github.com/metreniuk/system-design-labs/blob/main/labs/04-read-heavy-request-path/README-ro.md)
- [Lecția 5 – Horizontal Scaling, Caching, and Availability](https://github.com/metreniuk/system-design-labs/blob/main/lectures/lecture-05-horizontal-scaling-caching-and-availability.md)
- [Redis CLI](https://redis.io/docs/latest/develop/tools/cli/)
- [Redis SET](https://redis.io/docs/latest/commands/set/)
- [Redis TTL](https://redis.io/docs/latest/commands/ttl/)
- [Persistență Redis](https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/)

Documentele repository-urilor au fost consultate pe ramura main. Nu a fost modificat repository-ul profesorului.
