# RFC – Modificări sigure ale Watchlist-ului privat

**Autor:** Gurău Maxim

**Stare:** propunere pentru revizuire

**Părinte:** [SYSTEM-DESIGN.md](SYSTEM-DESIGN.md)

**Contract:** [OpenAPI laborator 5](../lab-5/openapi.json)

## 1. Problema și limita funcționalității

Utilizatorul adaugă sau elimină un Stock și poate pierde răspunsul chiar dacă salvarea s-a produs. Mai multe instanțe Dashboard și mai multe taburi pot trimite operații concurente. Un design limitat la „INSERT și DELETE” nu explică apartenența, duplicatele, răspunsul pierdut și citirea după scriere. De aceea funcționalitatea necesită proiectare la nivel mediu.

Acopăr GET Watchlist, POST element, DELETE element, identitatea externă, verificarea eligibilității Stock, tranzacția locală în Watchlist Store și recuperarea clientului. Nu acopăr portofoliu, tranzacții financiare, partajare, notificări sau autentificarea furnizată de un IdP. Nu există necesitate de procesare asincronă pentru confirmarea unei simple apartenențe.

## 2. Cerințe și ținte

### MUST

- Fiecare operație folosește owner_subject din token verificat; nici corpul, nici URL-ul nu aleg alt proprietar.
- O pereche watchlist_id–stock_id există cel mult o dată.
- Răspunsul de succes se emite numai după salvarea durabilă confirmată sau după constatarea autoritativă că starea dorită există deja.
- O adăugare repetată a elementului prezent păstrează added_at; eliminarea unui element absent este succes fără efect suplimentar.
- GET după o scriere proprie confirmată citește starea autoritativă pe orice instanță, sub rezerva modificărilor concurente ulterioare.
- Un rezultat necunoscut este reconciliat prin citire; nu este tradus arbitrar în succes sau eșec.

### MUST NOT

- Datele private nu intră în Redis-ul public sau în cache HTTP partajat.
- O cerere neautorizată nu dezvăluie existența ori conținutul altui Watchlist.
- Un retry vechi nu este lansat automat după ce utilizatorul a emis o intenție opusă nouă.

### SHOULD

- UI serializează modificările pentru aceeași pereche utilizator–Stock, blochează dublul click cât cererea este în curs și păstrează o stare „rezultat necunoscut”.
- Instrumentele delistate rămân vizibile în lista existentă cu avertisment și pot fi eliminate.

Ținta existentă pentru citire este p95<=2 s. Nu inventez un SLO măsurat pentru scrieri: propun deadline de 2 s pentru răspuns, urmat de rezultat necunoscut/503 și reconciliere. Trebuie validat înainte de lansare. Citirile Watchlist la 3.000 utilizatori sunt 30 RPS stabile și 84 RPS la deschidere înaintea marjei (30+54); contribuția cu 10% este 92,4 RPS. Aceasta nu este o măsurătoare a scrierilor. Limita de 30 modificări/minut/identitate din lab 5 este politică de admitere, nu estimare de volum.

## 3. Interacțiuni, date și contracte

```mermaid
flowchart LR
    U["Browser"]
    subgraph A["Dashboard Application"]
        I["Identity and Access"]
        V["Watchlist Component"]
        I --> V
    end
    W["Watchlist Store autoritativ"]
    M["Market Data Store lider"]
    U --> I
    V --> W
    V --> M
```

Diagrama deschide un singur container: Dashboard Application. Gateway-ul poate selecta orice instanță; nu este nevoie de afinitate IP. Citirea de eligibilitate pentru o adăugare nouă este o citire strictă rară a liderului Market Data Store, prevăzută în laboratorul 4; nu folosește prețurile publice și nu consumă ascuns capacitatea replicilor calculată pentru acestea.

Date importante: WATCHLIST(watchlist_id, owner_subject, created_at), WATCHLIST_ITEM(watchlist_id, stock_id, added_at), STOCK(stock_id, active). Schema logică este cea din laboratorul 5. Nu stochez câștiguri, cantități sau copii de preț în apartenență. Protecția unicității și tranzacțiile sunt cerințe de implementare, fără alegerea tipurilor SQL în acest document.

| Operație | Contract |
|---|---|
| GET /v1/me/watchlist | Token obligatoriu; page/size din lab 5; 200 numai cu lista proprie, fără cache; 503 dacă sursa autoritativă nu poate fi citită |
| POST /v1/me/watchlist/items | Corp numai stockId; 201 cu Location și addedAt pentru nou, 200 cu același addedAt pentru existent; 404 necunoscut; 409 inactiv pentru o apartenență nouă |
| DELETE /v1/me/watchlist/items/{stockId} | 204 fără corp dacă eliminarea este confirmată sau elementul era absent; selectare numai în lista proprietarului |

Toate au 400/401/429/503 conform contractului. Cache-Control pentru privat este `private, no-store`. Un stock_id sintactic valid nu conferă drepturi. Codul furnizat în lab 5 este doar schelet; această secțiune descrie implementarea de realizat.

### Invariante și concurență

1. Unicitatea owner_subject→Watchlist și listă–Stock se aplică în stocare, nu printr-un simplu „verifică apoi inserează” fără protecție atomică.
2. Pentru două POST concurente, unul creează elementul și primește 201; celălalt observă elementul confirmat și primește 200. Există un singur added_at.
3. Pentru POST și DELETE concurente, starea finală este dată de ordinea tranzacțiilor confirmate pe acea pereche. Citirea proprie după scriere nu interzice o scriere ulterioară din alt tab.
4. O operație repetată este sigură pentru aceeași intenție cât timp nu există o operație opusă intermediară. Dacă DELETE a urmat unui POST, un nou POST poate adăuga din nou: idempotent nu înseamnă protecție împotriva intențiilor vechi.
5. Eligibilitatea active este verificată pe sursa autoritativă înaintea inserării noi. Nu există tranzacție atomică între cele două store-uri: contractul este „activ la verificare”, nu „niciodată nu poate deveni inactiv înainte de commit”. O delistare concurentă poate lăsa un element inactiv în listă, pe care UI îl marchează și permite eliminarea. Dacă produsul cere interdicție strictă la commit, este necesară o decizie nouă de consistență între stocări.
6. Un failover Watchlist nu poate anunța succes pe un nod nou care a pierdut scrieri confirmate. Alegerea replicării și confirmării durabile trebuie să susțină această invariantă; până atunci serviciul rămâne indisponibil, nu returnează fals o stare veche drept curentă.

## 4. Calea normală

```mermaid
sequenceDiagram
    actor U as Utilizator
    participant A as Dashboard
    participant W as Watchlist Store
    participant M as Market Data Store lider
    U->>A: POST stockId cu token
    A->>A: Valideaza token si intrare
    A->>W: Citeste apartenenta proprie
    alt Element deja prezent
        W-->>A: Element confirmat
        A-->>U: 200 cu addedAt existent
    else Element absent
        A->>M: Verifica Stock activ
        alt Stock eligibil
            M-->>A: Identitate valida si activ
            A->>W: Tranzactie de adaugare unica
            W-->>A: Commit sau element concurent existent
            A-->>U: 201 nou sau 200 existent
        else Necunoscut inactiv sau sursa indisponibila
            A-->>U: 404 sau 409 sau 503
        end
    end
    U->>A: GET Watchlist pe orice instanta
    A->>W: Citire proprie autoritativa
    W-->>A: Starea confirmata
    A-->>U: 200 lista privata
```

Succesul există la commit, nu la click și nu la primirea cererii. Pentru GET se citește numai proprietarul. DELETE folosește o tranzacție care elimină perechea din lista proprie; dacă perechea lipsește, rezultatul dorit este deja adevărat și răspunsul este 204. Eliminarea nu necesită un preț disponibil sau un furnizor funcțional.

## 5. Eșec, răspuns pierdut și recuperare

```mermaid
sequenceDiagram
    participant B as Browser
    participant A as Dashboard 1
    participant W as Watchlist Store
    participant C as Dashboard 2
    B->>A: POST stockId
    A->>W: Salveaza apartenenta unica
    W-->>A: Commit confirmat
    Note over B,A: Raspuns pierdut sau instanta oprita
    B->>B: Marcheaza rezultat necunoscut
    B->>C: GET Watchlist cu acelasi utilizator
    C->>W: Citire autoritativa
    alt Element prezent
        W-->>C: Element confirmat
        C-->>B: 200 lista cu element
        B->>B: Confirma starea dorita
    else Element absent si intentia ramane adaugare
        W-->>C: Lista fara element
        C-->>B: 200 lista
        B->>C: Repeta POST limitat
        C->>W: Adaugare unica dupa reverificare
    else Stocare indisponibila
        C-->>B: 503
        B->>B: Pastreaza rezultatul necunoscut
    end
```

Diagrama abreviază reverificarea Stock din calea normală pentru ultimul POST. Reconcilierea parcurge paginile necesare; absența pe prima pagină nu dovedește lipsa din listă. La depășirea limitei de navigare, UI nu afirmă absența și poate repeta POST numai dacă intenția de adăugare rămâne actuală, deoarece serverul detectează apartenența existentă.

| Punct de eșec | Ce știm | Recuperare |
|---|---|---|
| Înainte de tranzacție | Nu există efect confirmat din această încercare | Retry limitat al intenției încă actuale |
| Eroare cu rollback confirmat | Acea tranzacție nu a schimbat lista | Se poate reîncerca după recuperare |
| Timeout după trimiterea tranzacției | Commit-ul poate exista | Citire autoritativă și reconciliere; nu promit rollback |
| După commit, înainte de răspuns | Apartenența este durabilă | GET sau repetare fără duplicat, dacă nu există intenție opusă ulterioară |
| Cădere a instanței | L1 și cererea locală se pierd | Altă instanță folosește același owner_subject și același store |
| Store indisponibil | Nu pot determina starea actuală | 503, Retry-After, UI păstrează „necunoscut” |

Nu fac retry automat nelimitat și nu retrimit POST după o eliminare ulterioară intenționată. În mai multe taburi, UI recitește starea după finalizare; nu pretinde că ultimul răspuns sosit este neapărat ultima tranzacție.

## 6. Alternative și ADR

Ambele variante respectă proprietarul, commit-ul durabil și citirea după scriere.

| Criteriu | A. Apartenență unică și reconciliere | B. Registru durabil de comenzi idempotente |
|---|---|---|
| Model | Starea listă–Stock este sursa adevărului | Aceeași stare plus operation_id, amprentă cerere și rezultat |
| Retry | POST existent returnează 200; DELETE absent 204 | Clientul repetă aceeași cheie de operație și primește rezultatul păstrat |
| Răspuns pierdut | GET și verificarea intenției curente | Reutilizarea cheii oferă rezultat stabil pe durata retenției |
| Concurență | Ordinea tranzacțiilor; clientul nu reia intenții opuse vechi | Aceeași ordine, dar duplicatele aceleiași comenzi nu se reaplică |
| Cerințe suplimentare | Unicitate, tranzacții, client cu stare necunoscută | Persistarea atomică a rezultatului, retenție și validarea reutilizării cheii cu alt corp |
| Cost și limită | Mai simplu; nu păstrează răspunsul original 201 după retry și nu rezolvă automat intenții opuse | Mai multă stocare și logică; protecția expiră conform retenției, nu „exactly once” nelimitat |
| Compatibilitate | Folosește API-ul lab 5 exact | Necesită contract nou pentru cheia de operație și politica ei |

**ADR-WL-01 — propus:** selectez A pentru operațiile de apartenență fără efecte financiare și pentru continuitatea contractului lab 5. Motivul decisiv: starea dorită poate fi citită și aplicată fără duplicate, fără registru de rezultate. Consecință negativă: clientul trebuie să reconcilieze rezultatul necunoscut și să nu retrimită intenții vechi după operații opuse. Dacă produsul cere reluarea exactă a rezultatului unei operații sau fluxuri offline, revizuiesc alegerea spre B și versionez/extind explicit contractul; nu o introduc pe ascuns.

## 7. Implementare, lansare și verificări

1. Adaugă regulile de proprietar și unicitate în Watchlist Store, apoi operațiile tranzacționale.
2. Leagă autentificarea reală de owner_subject; verifică izolarea cu două identități distincte.
3. Implementează POST/DELETE și citirea autoritativă pe fiecare instanță; aplică no-store.
4. Implementează UI pentru pending/confirmed/unknown și reîncercare limitată.
5. Simulează pierderea răspunsului și oprirea procesului după commit înaintea lansării limitate.
6. Urmărește erori, timpul de commit, conflicte de unicitate, retry-uri și reconciliere; nu loga token-uri sau lista privată integrală.

Rollback-ul dezactivează noul cod, păstrând datele confirmate; nu șterge lista și nu înlocuiește starea cu o copie Redis. Nu schimb schema incompatibil înainte ca versiunea veche a aplicației să nu mai fie folosită.

| Test de acceptare planificat | Rezultat cerut |
|---|---|
| Două POST concurente pentru aceeași pereche | Un singur element, un singur added_at; 201 și 200 |
| POST repetat după răspuns pierdut | Niciun duplicat, citire autoritativă confirmă starea |
| DELETE repetat | 204 de fiecare dată, fără corp |
| Token A și date ale B | Nicio citire/modificare a listei lui B |
| ownerId injectat în corp | 400; nu selectează alt proprietar |
| Crash după commit | Altă instanță poate citi schimbarea |
| POST urmat de DELETE și răspunsuri inversate | UI recitește și nu reia automat POST-ul vechi |
| Store indisponibil | Fără succes fals, fără citire stale prezentată drept autoritativă |
| Delistare concurentă | Comportament conform regulii „activ la verificare”; elementul poate fi eliminat |

Aceste teste de integrare sunt **neexecutate**. Lab 5 testează doar contractul, validarea și respingerea accesului în schelet, nu tranzacțiile acestei funcționalități.

## 8. Riscuri și întrebări deschise

| Problemă | Responsabil | Acțiune | Până când |
|---|---|---|---|
| Retry vechi poate inversa intenția nouă | Frontend / Maxim | Serializează pe Stock, verifică intenția și recitește | Înainte de testul de acceptare UI |
| Scrieri confirmate pierdute la failover | Platformă | Alege politica de replicare/confirmare pentru Watchlist și testează crash | Înainte de lansare |
| Eligibilitate schimbată între două store-uri | Produs și backend | Confirmă semantica „activ la verificare” sau cere un design mai strict | Înainte de aprobarea RFC |
| Volumul scrierilor necunoscut | Produs / Maxim | Estimează și testează adăugări/eliminări; nu deduce din RPS de citire | Înainte de dimensionare |
| Număr maxim de elemente Watchlist neprecizat | Produs | Stabilește limită compatibilă cu navigarea de maximum 100 pagini | Înainte de implementarea completă |
| Mai multe identități/issuer-e | Backend | Definește owner_subject unic prin issuer și subiect | Înainte de integrarea autentificării |

Decizia de alternativă poate fi revizuită după clarificările care afectează semantica; detaliile de performanță se rezolvă înainte de lansare. Rolurile sunt propuse pentru proiect, nu persoane care au aprobat deja documentul.

## Surse

- [Lecția despre documente de proiectare și ADR](https://github.com/metreniuk/system-design-labs/blob/main/lectures/lecture-10-engineering-design-documents-rfcs-and-adrs.md): alternative la același nivel, punct de succes, eșec și recuperare.
- [Lab 5 personal](../lab-5/README.md): identitate, modele și contracte.
- [Lab 3 personal](../../laborator3/README.md): confirmare numai după salvare și citirea Watchlist după scriere.
