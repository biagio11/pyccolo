# Pyccolo

Un quaderno Python nel browser, come Colab e Jupyter, anche dal telefono.
Pensato per chi a scuola non può installare Python o le sue librerie.

**Provalo:** https://pyccolo.netlify.app · per le verifiche: https://pyccolo.netlify.app/verifica

## Cosa fa

- **Celle di codice e di testo** come in Colab: Maiusc+Invio, Ctrl+Invio, Alt+Invio, Ctrl+F9
  (esegui tutto), aggiungere, spostare e cancellare celle (con Annulla), Riavvia. Errori con un
  suggerimento in italiano. `input()` funziona. Un ciclo infinito viene fermato dopo 30 secondi.
- **Python 3.13** (Pyodide 0.29.5). Le librerie si scaricano da sole al primo `import`: numpy,
  pandas, matplotlib, scipy, scikit-learn, statsmodels, sympy, networkx e le altre centinaia di
  Pyodide; openpyxl per `read_excel` e `to_excel`. Quelle che mancano si installano da PyPI con
  `%pip install nome` (servono versioni scritte solo in Python). PyTorch e TensorFlow nel browser
  non ci sono. I grafici finiscono nel quaderno come in Colab.
- **File .ipynb**: apre e salva quaderni di Colab e Jupyter (anche trascinandoli sulla pagina),
  **più quaderni aperti come schede**, ognuno con le sue variabili. Il nome del file si cambia in alto. `from google.colab import files` e `files.upload()`
  funzionano: chiedono di scegliere il file.
- **Dati**: «Carica dati» o trascinamento. Prima di caricarli si vede la tabella (separatore,
  decimali e codifica del csv indovinati e modificabili, fogli dell'xlsx) con il codice
  `pd.read_csv(...)` pronto da mettere in una cella. I file creati da Python si possono scaricare.
- Il lavoro resta anche **nel browser** (IndexedDB): riaprendo la pagina il quaderno torna com'era.
- **Impostazioni**: tema, dimensione del codice, larghezza, suggerimenti negli errori, tempo
  massimo di una cella, da dove scaricare Python, spazio occupato, cancellazione di tutti i dati.

### Modalità verifica (`/verifica`)

All'inizio chiede nome, cognome, classe e fila e il file .ipynb della verifica (avvisa se la fila
scelta non è quella scritta nel nome del file). Niente quaderno di esempio e niente suggerimenti
negli errori. **Salva** crea `Cognome_Nome_fila_X.ipynb`. La frase di Colab «Alla fine: Esegui
tutto (Ctrl+F9) … Classroom.» viene sostituita da quella per Pyccolo.

Il file salvato ha in fondo una cella «Registro del file» (aperto, file aperto, salvato, ripreso
dal salvataggio automatico, con data e ora) e gli stessi dati nei metadati, alla voce
`registro_verifica`. È un deterrente, non una firma: chi sa cos'è un JSON può modificarlo.

Niente account, niente statistiche, niente cookie: tutto gira nel browser e nessun dato esce dal
dispositivo.

### Da dove arriva Python

Pyodide e le librerie si scaricano da **jsDelivr** (circa 5 MB per Python, 18 MB con pandas e
matplotlib) e `web/sw.js` li tiene sul dispositivo: dalla seconda apertura non si scarica più
niente, e Python parte anche senza internet. Il sito serve solo l'app (circa 100 KB), così anche
con molti studenti il traffico di Netlify resta minimo. I file di Pyodide sono controllati con
l'impronta SHA-256 (in `sw.js`), i pacchetti con quelle di `pyodide-lock.json`.

Se jsDelivr è bloccato (per esempio dalla rete di una scuola), Python arriva da una copia sul
sito stesso (`web/pyodide/`, con numpy, pandas, matplotlib e openpyxl), che si può anche scegliere
nelle impostazioni.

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
dipendenze hanno ciascuna la propria licenza libera (BSD, PSF, MIT e simili): elenco in
`web/licenses.html`.
