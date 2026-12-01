# Verificarea contractului API

## Verificări executate

Comenzi rulate din `SD/lab-5`:

```sh
npm run generate
npm test
```

Cele trei teste automate au trecut:

1. OpenAPI generat este valid, conține cele opt operații și corespunde sursei; exemplele sunt validate față de scheme.
2. Autentificarea implicită respinge token-urile, fără a acorda acces în schelet.
3. Intrările invalide și câmpurile controlate de server sunt respinse cu 400; o cerere validată ajunge la stub-ul 501.

## Verificarea vizuală — nefinalizată

Serverul Swagger UI a fost pornit local, dar vizualizatorul nu a putut fi inspectat: browserul integrat nu a accesat adresa locală, iar instrumentul de control a oprit accesul la Firefox. Nu există captură de ecran și nu declar această cerință îndeplinită.

Pentru finalizare, rulează `npm start`, deschide `http://127.0.0.1:8765/docs/` în browser și verifică operațiile, autentificarea Bearer și exemplele `filtered`, `empty` și eroarea 400 de la GET /v1/stocks. Salvează o captură în `assets/` și adaugă referința aici. Această dovadă vizuală rămâne necesară pentru predarea completă cerută de enunț.

## Limite

Nu au fost executate teste pe o bază de date reală, Redis, JWT real, tranzacții Watchlist, failover sau încărcare. Funcțiile de business sunt neimplementate, conform posibilității de a livra stub-uri în enunțul laboratorului 5. Testele automate verifică doar contractul și comportamentul scheletului.
