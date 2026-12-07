# Pyccolo

Un quaderno Python nel browser, come Colab e Jupyter, anche dal telefono.
Pensato per chi a scuola non può installare Python o le sue librerie.

**Provalo:** https://pyccolo.netlify.app · per le verifiche: https://pyccolo.netlify.app/verifica

## Cosa fa

- **Celle di codice e di testo** come in Colab: Maiusc+Invio, Ctrl+Invio, Alt+Invio, Ctrl+F9
  (esegui tutto), aggiungere, spostare e cancellare celle (con Annulla), Riavvia. Errori con un
  suggerimento in italiano. `input()` funziona. Un ciclo infinito viene fermato dopo 30 secondi.
- **Python 3.13 con pandas, numpy e matplotlib** (Pyodide 0.29.5), più openpyxl per
  `read_excel` e `to_excel`. I grafici finiscono nel quaderno come in Colab.
- **File .ipynb**: apre e salva quaderni di Colab e Jupyter (anche trascinandoli sulla pagina).
  Il nome del file si cambia in alto. `from google.colab import files` e `files.upload()`
  funzionano: chiedono di scegliere il file.
- **Dati**: «Carica dati» (o trascinamento) mette csv e xlsx a disposizione di pandas.
- Il lavoro resta anche **nel browser** (IndexedDB): riaprendo la pagina il quaderno torna com'era.
- **Tema** chiaro e scuro.

### Modalità verifica (`/verifica`)

All'inizio chiede nome, cognome, classe e fila e il file .ipynb della verifica (avvisa se la fila
scelta non è quella scritta nel nome del file). Niente quaderno di esempio e niente suggerimenti
negli errori. **Salva** crea `Cognome_Nome_fila_X.ipynb`. La frase di Colab «Alla fine: Esegui
tutto (Ctrl+F9) … Classroom.» viene sostituita da quella per Pyccolo.

Il file salvato ha in fondo una cella «Registro del file» (aperto, file aperto, salvato, ripreso
dal salvataggio automatico, con data e ora) e gli stessi dati nei metadati, alla voce
`registro_verifica`. È un deterrente, non una firma: chi sa cos'è un JSON può modificarlo.

Niente account, niente statistiche, niente cookie: tutto gira nel browser e nessun dato esce dal
dispositivo. Pyodide e le librerie sono serviti dallo stesso sito, non da una CDN.

[Informativa sulla privacy](https://pyccolo.netlify.app/privacy.html) · [Termini di utilizzo](https://pyccolo.netlify.app/terms.html)

## Provarlo in locale

```bash
node tool/fetch-pyodide.mjs   # scarica Pyodide e le librerie in web/pyodide/ (circa 29 MB, controlla gli sha256)
node tool/serve.mjs 8090      # serve web/ con gli stessi header di produzione (web/_headers)
```

## Pubblicare

`netlify deploy --dir web --prod` (dopo `node tool/fetch-pyodide.mjs`). In alternativa
`netlify.toml` lancia lo stesso script su Netlify. `/verifica` è una riscrittura in
`web/_redirects`; la modalità la sceglie `web/tema.js` dal percorso.

## Licenze

Codice: MIT (vedi `LICENSE`). Pyodide: MPL 2.0. numpy, pandas, matplotlib, openpyxl e le loro
dipendenze hanno ciascuna la propria licenza libera (BSD, PSF, MIT e simili).
