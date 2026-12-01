# Laboratorul 6 – Documentele de proiectare

**Student: Gurău Maxim**

**Produs: Personal Investment Dashboard**

## Documente de predat

1. [SYSTEM-DESIGN.md](SYSTEM-DESIGN.md): proiectarea întregului sistem, cerințe, arhitectură, alternative, riscuri și pregătirea implementării.
2. [FEATURE-DESIGN.md](FEATURE-DESIGN.md): proiectarea modificărilor Watchlist, inclusiv apartenență, concurență, repetări și răspunsuri pierdute.

Punctul de plecare este [modelul și API-ul din laboratorul 5](../lab-5/README.md), împreună cu laboratoarele 1–4. Documentele sunt propuneri pentru revizuire, nu afirmații că aplicația de producție este implementată sau că profesorul a aprobat deciziile.

## Clarificarea numerotării

[Folderul oficial 06-design-documents](https://github.com/metreniuk/system-design-labs/blob/main/labs/06-design-documents/README.md) are în prezent titlul intern „Lab 10”. Am urmat conținutul din folderul 06 pentru laboratorul 6 cerut și [lecția despre engineering design documents, RFC și ADR](https://github.com/metreniuk/system-design-labs/blob/main/lectures/lecture-10-engineering-design-documents-rfcs-and-adrs.md) indicată acolo. Nu am inventat un alt enunț și nu am modificat repository-ul profesorului.

## Acoperirea cerințelor

| Cerință | Loc |
|---|---|
| Problemă, scop, actori, obiective, non-obiective | SYSTEM-DESIGN, secțiunea 1 |
| MUST, SHOULD, MUST NOT | SYSTEM-DESIGN, secțiunea 2 |
| Măsuri, ținte și condiții de operare | SYSTEM-DESIGN, secțiunea 3 |
| System View și Container View | SYSTEM-DESIGN, secțiunea 4 |
| Flux la limita sistemului, succes și defectare | SYSTEM-DESIGN, secțiunea 5 |
| Două variante de sistem și o decizie | SYSTEM-DESIGN, secțiunea 6 |
| Riscuri, responsabili, acțiuni și termene | Ambele documente, secțiunile finale |
| Funcționalitate cu interacțiuni, date și invariantă | FEATURE-DESIGN, secțiunile 1–3 |
| Flux normal, eșec și recuperare | FEATURE-DESIGN, secțiunile 4–5 |
| Două variante viabile la același nivel de detaliu | FEATURE-DESIGN, secțiunea 6 |

Nu sunt necesare implementări ale aplicației pentru acest laborator. Scenariile de acceptare din documente sunt **planificate, neexecutate**. Verificările de contract executate în laboratorul 5 nu dovedesc tranzacții, failover sau performanță reală. Diagramele folosesc etichete simple, fără HTML.

## Cercetare

Enunțul oficial a stabilit cele două niveluri de detaliu; lecția a confirmat separarea RFC de ADR, necesitatea a două alternative viabile și atribuirea fiecărui risc unui responsabil. La prezentare, sursele se pot deschide live și compara cu secțiunile de mai sus; nu afirm că această demonstrație a avut deja loc.
