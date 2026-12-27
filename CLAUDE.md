# Maratona NYC 2027 · CLAUDE.md

Web app (PWA) personale di Simone per prepararsi alla Maratona di New York del 7 novembre 2027, con obiettivo massimo 4:30:00. Piano di 51 settimane, dal 16/11/2026 al 7/11/2027. Simone registra ogni corsa, il piano si adatta alle corse saltate, la previsione e l'obiettivo si aggiornano e ogni corsa riceve un feedback calcolato offline.

## Principi
- **Nessuna dipendenza e nessun backend.** HTML, CSS e JS vanilla. I dati stanno in `localStorage` (chiave `nycplan.v1`) sul telefono; il backup si fa da Impostazioni → Esporta (JSON).
- **Offline.** `public/sw.js` usa la strategia "rete prima, cache se offline". Alza `CACHE` (`nyc27-vN`) a ogni rilascio.
- **Aspetto Apple (iOS HIG).** Font di sistema (SF), colori di sistema iOS con tema chiaro e scuro, liste raggruppate, fogli dal basso, tab bar, anelli. Niente librerie UI.
- **Interfaccia in italiano**, numeri all'italiana (virgola decimale), ritmi in min/km.

## Struttura
```
src/index.html       interfaccia (CSS + JS inline): schede Oggi, Piano, Andamento, Diario e fogli modali
src/engine.js        motore puro con placeholder __PLAN__ (sostituito in build)
src/verifica.js      verifica del piano («Il piano regge?»): funzioni pure sopra il motore e i dati di salute
src/plan-data.json   le 51 settimane: [fase, mar, gio, ven, dom, nota], sessione = [km, descrizione]
build.py             copia src/ in public/, inietta il piano dentro engine.js e lancia piano-json.js
piano-json.js        genera public/piano.json (piano di base settimana per settimana) dal motore
public/              ciò che viene servito (index.html, engine.js, sw.js, manifest, icons/, piano.json)
calendario/promemoria.gs   Google Apps Script: ogni sabato mette la settimana dopo nel calendario "Maratona NYC" e notifica alle 9
test-engine.js       scenari di prova del motore in Node (stampa a video, non asserisce)
test-calendario.js   test con asserzioni di piano.json e delle funzioni pure di promemoria.gs
test-verifica.js     test con asserzioni della verifica e dell'import dei dati di salute (dati inventati)
Dockerfile, nginx.conf   immagine nginx:alpine per Coolify (porta 80)
```

## Comandi
```bash
python3 build.py                      # sempre, dopo ogni modifica a src/ (serve Node per piano.json)
node test-engine.js                   # scenari: piano seguito, malattia, settimane ferme, giovedì saltato, feedback
node --test test-calendario.js        # piano.json e logica del promemoria Google Calendar
node --test test-verifica.js          # verifica del piano e import dei dati di salute
cd public && python3 -m http.server 8765   # prova in locale; ?oggi=2027-02-11 simula una data
docker build -t nyc27 . && docker run -p 8080:80 nyc27
```

## Motore (`engine.js`): regole da rispettare
- **Forma (VDOT, Daniels).** Media pesata delle stime per corsa: test ×4, gare o corse a tutta ×3, FC media ×0.6, sforzo percepito ×0.3, con decadimento di 21 giorni. Si aggiunge una stima "a priori": partenza personale + curva `CURVE` del piano × costanza, peso 1.2. Dopo 10 giorni senza corse la forma cala dello 0,3% al giorno, fino a un massimo del 7%.
- **Previsione.** `predict(VDOT + guadagno restante della curva × costanza 6 settimane) × 1.04` (margine prima maratona) × fattore di resistenza in base al lungo massimo delle settimane 41–50.
- **Adattamento.** Le corse saltate non si recuperano mai. Il giovedì di qualità saltato passa al venerdì della stessa settimana. Il tetto settimanale è `1.15 × max(km effettivi delle 3 settimane precedenti) + 2`, mai sotto il 50% del piano. Il tetto del lungo è `1.15 × corsa più lunga degli ultimi 21 giorni + 1.5`. Malattia o dolore attivano 7 giorni di prudenza: qualità sostituita da corsa facile, km × 0.8. Una sessione passata e non registrata conta come saltata ("missed").
- **Obiettivo.** Lo stato è `ok` / `warn` (+5 min) / `bad`. L'obiettivo realistico è la previsione arrotondata ai 5 minuti superiori. Il ritmo gara usa `max(obiettivo, previsione)`: dalla settimana 38 la previsione "se continui così", prima quella "se segui il piano".
- I test di controllo e i loro obiettivi stanno in `TESTS`: settimane 8, 20, 28 e 46.
- **Test da sforzo** (impostazioni `vo2max`, `vt1`, `vt2`, facoltative). Con il VO2max: partenza = `LAB_FRAC` (0,92) × VO2max; i guadagni della curva sono riscalati (`startOf`, `gainBetween`) per arrivare a `CURVE` finale, con almeno il 10% di crescita; gli obiettivi dei test diventano `predictSec` della curva attesa a quella data, arrotondati ai 30"; il ritmo facile usa `EASY_FRAC_LAB`. Con VT1 e VT2: `hrZones` dà FC facile fino a VT1 + 10, soglia VT2 − 8…VT2, ripetute oltre VT2; nelle facili il feedback guarda la FC prima del ritmo. Senza questi dati il motore resta identico a prima.

## Verifica del piano e dati di salute (`verifica.js`)
- Card «Il piano regge?» in cima ad Andamento, dettagli in un foglio. `Verifica.review(M, state, salute, oggi)` restituisce verdetto (`ok` / `correggere` / `rivedere`), controlli e azioni. Non modifica il motore: legge `E.compute`.
- Controlli sul piano (bastano le corse dell'app): costanza delle ultime 4 settimane complete (≥80% ok, ≥60% attenzione), lungo degli ultimi 21 giorni contro il lungo di base più alto delle prossime 3 settimane (≥85% ok, ≥65% attenzione), stima gara seguendo il piano rispetto all'obiettivo (+10 minuti = attenzione). Due rossi su tre = «va rivisto».
- Controlli sul corpo (servono i dati di salute): tempo in zona facile, metri per battito, HRV e FC a riposo a 7 giorni contro i 60 prima, sonno, palestra, VO2max del Watch, peso e piano alimentare, cadenza e recupero della FC. Letture da sportivo, nessuna diagnosi.
- I dati di salute arrivano da un file preparato sul Mac (`01_Progetti/2026-Obiettivo-Maratona/lavoro/salute_per_app.py`, `"tipo": "nyc27-salute"`) e si importano da Impostazioni → Importa da file. Stanno in `localStorage` con la chiave `nycplan.salute.v1`, separati dal piano. Questo import **non sostituisce** i dati: aggiunge le corse del Watch che mancano (stesso giorno, stessa seduta o corsa gemella entro 2 giorni con km e tempo entro il 5% = già presente) e completa solo i valori del test da sforzo lasciati vuoti. Il backup dell'app invece continua a sostituire tutto.
- I dati di salute non vanno mai nel repository: niente file `salute-per-app-*.json` qui.

## Promemoria Google Calendar (`calendario/promemoria.gs`)
- Gira su Google Apps Script con l'account di Simone, non sul server. Trigger: sabato tra le 7 e le 8 (Europe/Rome).
- Legge `https://corsa.ragazzodelcoaching.com/piano.json`: cambiare la struttura di `piano.json` rompe lo script, quindi aggiorna insieme `piano-json.js`, `promemoria.gs` e `test-calendario.js`.
- Usa il piano di **base**: gli adattamenti dipendono dalle corse registrate, che restano sul telefono.
- Eventi di giornata intera senza promemoria, marcati con il tag `maratonaNyc=corsa`; un evento di 15 minuti alle 9:00 del giorno di esecuzione (`maratonaNyc=riepilogo-N`) con notifica a 0 minuti. Rilanciare lo script rifà la settimana senza doppioni.
- `Utilities.formatDate` usa i formati di Java: ogni lettera è un codice, quindi le parole vanno fuori dal formato (o tra apici). Un "alle" dentro il formato dava "Argomento non valido".
- Le funzioni pure (`lunediDopo`, `settimanaDel`, `titoloEvento`, `descrizioneEvento`, `riepilogo`, `minutiRiepilogo`) si provano in Node; quelle con i servizi Google no. Dopo una modifica, aggiorna lo script anche su script.google.com: non si sincronizza da solo.

## Convenzioni
- Modifica `src/`, poi lancia `build.py`. Non toccare a mano `public/index.html` e `public/engine.js`.
- Ogni modifica al motore va provata con `node test-engine.js` prima del commit.
- Non mettere nel repository dati personali o backup JSON di corse.
- Lo stato del lavoro in corso sta in `HANDOFF.md`, che è volatile; questo file resta stabile.
