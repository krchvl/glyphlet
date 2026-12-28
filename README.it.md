<div align="center">

<img src="src/assets/brand/glyphlet-icon-light-vector.svg" alt="Logo di Glyphlet" width="76" />

# Glyphlet

**Traduzione privata. Proprio dove leggi.**

Pagine web e testo tradotti sul tuo dispositivo. Nessun account. Nessuna chiave API di traduzione.

[![Status: Preview](https://img.shields.io/badge/status-preview-64748B?style=flat-square)](#installazione)
[![Chrome 127+](https://img.shields.io/badge/Chrome-127%2B-4285F4?style=flat-square&logo=googlechrome&logoColor=white)](docs/compatibility.md)
[![Firefox Desktop 149+](https://img.shields.io/badge/Firefox-149%2B-FF7139?style=flat-square&logo=firefoxbrowser&logoColor=white)](docs/compatibility.md)
[![Translation: On device](https://img.shields.io/badge/translation-on_device-4D4CEB?style=flat-square)](#privacy-e-sicurezza)

[English](README.md) · [Deutsch](README.de.md) · [Español](README.es.md) · [Français](README.fr.md) · **Italiano** · [简体中文](README.zh-CN.md)

La traduzione copre le sezioni per gli utenti. Sviluppo, comandi di verifica e architettura sono solo nel [README in inglese](README.md).

</div>

## Tradurre nella finestra popup

Scegli una coppia di lingue, digita o incolla il testo e leggi la traduzione accanto all’originale. Inverti la direzione quando la conversazione cambia verso.

<p align="center">
  <img src="docs/media/text-translation.gif" alt="La finestra popup reale di Glyphlet: digitazione di testo inglese, ricezione dello spagnolo, scambio delle lingue e traduzione di una nuova frase spagnola in inglese" width="504" />
</p>

<p align="center">
  <sub>Inglese → spagnolo → inglese · Traduzione locale reale · Fino a 5.000 caratteri</sub>
</p>

## Leggere l’intera pagina

Traduci sul posto il contenuto supportato della pagina, mantieni i link e la formattazione in linea supportati e torna all’originale con **Ripristina originale**.

![Traduzione di un articolo inglese in spagnolo e ripristino della pagina originale](docs/media/page-translation.gif)

<details>
<summary>Vedi la pagina tradotta come immagine fissa</summary>

![Pagina tradotta dall’inglese allo spagnolo accanto ai controlli di pagina di Glyphlet](docs/media/page-translation.png)

</details>

## Il tuo tema, il tuo spazio

Lo stesso spazio compatto in **Sistema**, **Chiaro** e **Scuro**, con selettori di lingua con ricerca e comandi di copia a portata di mano.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/popup-dark.png" />
    <img src="docs/media/popup-light.png" alt="Il traduttore di testo compatto di Glyphlet con inglese e spagnolo affiancati nel tema preferito" width="460" />
  </picture>
</p>

<p align="center">
  <sub><a href="docs/media/popup-light.png">Vedi chiaro</a> · <a href="docs/media/popup-dark.png">Vedi scuro</a> · <a href="docs/media/README.md">Informazioni sulle catture</a></sub>
</p>

### Traduzione di pagina a portata di mano

L’offerta compatta **«Tradurre questa pagina?»** si trova sopra il traduttore di testo. Aprila per scegliere le lingue della pagina, avviare la traduzione e regolare la traduzione automatica e i suggerimenti per il sito.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/popup-offer-dark.png" />
    <img src="docs/media/popup-offer-light.png" alt="Traduttore di testo di Glyphlet con l’offerta compatta per tradurre la pagina e la direzione inglese-spagnolo sopra" width="420" />
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/popup-page-controls-dark.png" />
    <img src="docs/media/popup-page-controls-light.png" alt="Controlli di traduzione di pagina espansi con selettori di lingua di origine e di destinazione, azione di traduzione della pagina, traduzione automatica del sito e preferenze dei suggerimenti" width="420" />
  </picture>
</p>

<p align="center">
  <sub>Offerta: <a href="docs/media/popup-offer-light.png">chiaro</a> / <a href="docs/media/popup-offer-dark.png">scuro</a> · Controlli di pagina: <a href="docs/media/popup-page-controls-light.png">chiaro</a> / <a href="docs/media/popup-page-controls-dark.png">scuro</a></sub>
</p>

## Pensato per la lettura quotidiana

| Locale per progettazione                                                                                              | Pagine familiari                                                                                                     | Preferenze personali                                                                                                       |
| :-------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------- |
| Bergamot gira sul tuo dispositivo. Le risorse linguistiche scaricate vengono riutilizzate per le traduzioni successive. | Traduci sul posto, mantieni la struttura supportata della pagina e ripristina l’originale quando serve.               | Salva coppie di lingue, traduci i siti automaticamente e controlla quali siti e lingue offrono la traduzione.               |

I dizionari integrati e le tue frasi salvate mantengono coerenti le traduzioni di intere frasi o segmenti. Le risorse linguistiche vengono scaricate alla prima richiesta di traduzione; cambiare una preferenza non avvia alcun download. Le direzioni disponibili provengono dal catalogo incluso e alcune usano una lingua intermedia.

L’interfaccia segue per impostazione predefinita la lingua del browser (inglese, russo, tedesco, spagnolo, francese, italiano o cinese semplificato) e può essere cambiata nelle impostazioni; le lingue di traduzione si scelgono separatamente nella finestra popup.

---

## Installazione

Glyphlet è in anteprima. Compila il codice sorgente attuale per provare la versione documentata qui.

**Requisiti:** Node.js >= 22.15.0 e pnpm 12.16.1, come indicato in [package.json](package.json). Usa pnpm per installare le dipendenze ed eseguire gli script del progetto.

```sh
git clone https://github.com/krchvl/glyphlet.git
cd glyphlet
pnpm install --frozen-lockfile
```

### Chrome / Chromium

```sh
pnpm build
```

1. Apri `chrome://extensions` e attiva la **modalità sviluppatore**.
2. Scegli **Carica estensione non pacchettizzata** e seleziona `.output/chrome-mv3`.
3. Fissa Glyphlet, apri una pagina web e scegli una coppia di lingue nella finestra popup.

### Firefox per desktop

```sh
pnpm build:firefox
```

1. Apri `about:debugging#/runtime/this-firefox`.
2. Scegli **Carica componente aggiuntivo temporaneo** e seleziona `.output/firefox-mv3/manifest.json`.
3. Concedi all’estensione l’accesso alle pagine che desideri tradurre.

I componenti aggiuntivi temporanei di Firefox vengono rimossi al riavvio del browser. Le versioni minime configurate sono Chrome 127 e Firefox Desktop 149; vedi la [compatibilità con i browser](docs/compatibility.md) per i dettagli di esecuzione e le restrizioni.

Le build di produzione scaricano e verificano tramite hash i file del motore fissati. Per il primo download delle risorse di una coppia di lingue serve anche una connessione di rete.

## Privacy e sicurezza

- **Traduzione locale:** il contenuto delle pagine, il testo digitato e le frasi del dizionario vengono elaborati sul tuo dispositivo, senza un’API di traduzione remota.
- **Risorse verificate:** i dati linguistici vengono scaricati dalla CDN di Mozilla configurata nel catalogo incluso. L’installazione verifica dimensioni dei file e hash SHA-256. Il codice eseguibile del motore è incluso nell’estensione.
- **Archiviazione locale:** preferenze, ultimo testo digitato e ultimo risultato riuscito sono in `storage.local`; file di lingua e dizionari in IndexedDB. Le impostazioni privacy includono la pulizia del testo salvato e delle scelte di traduzione delle pagine.
- **Accesso esplicito del browser:** l’accesso agli host HTTP/HTTPS abilita la traduzione delle pagine; la navigazione nei frame usa `webNavigation`. Chromium usa anche un documento offscreen e una regola di intestazione di richiesta specifica per la CDN.
- **Contenuto non affidabile:** i messaggi di runtime vengono convalidati, l’HTML tradotto segue una lista di autorizzazione rigorosa e il DOM originale viene conservato per il ripristino.

Vedi il [modello di sicurezza](docs/security.md), i [permessi del browser](docs/compatibility.md) e il [ciclo di vita dei modelli](docs/models.md) per i dettagli di implementazione.

<details>
<summary>Restrizioni del browser e ambito attuale</summary>

Glyphlet traduce attualmente contenuti HTML supportati delle pagine e testo digitato nella finestra popup. Le pagine interne del browser, gli store delle estensioni e i visualizzatori PDF integrati sono limitati. I blocchi di pagina complessi possono restare nella lingua originale quando non è possibile una ricostruzione sicura.

I suggerimenti di lingua della pagina usano la lingua dichiarata dal documento. Le sostituzioni del dizionario richiedono una corrispondenza inequivocabile dell’intero segmento o della frase; i termini parziali dentro frasi più lunghe e segmenti HTML non vengono sostituiti.

Qualità, velocità e spazio di archiviazione dipendono dalle risorse linguistiche, dall’hardware e dalla struttura della pagina. Vedi lo [stato del progetto](PROJECT_STATE.md) e i [rischi tecnici](docs/technical-risks.md) per la copertura delle verifiche e il lavoro rimanente.

</details>

## Documentazione

[Indice della documentazione](docs/README.md) · [Usare Glyphlet](docs/usage.md)

[Stato del progetto](PROJECT_STATE.md) · [Architettura](docs/architecture.md) · [Supporto dei browser](docs/compatibility.md) · [Design system dell’interfaccia](docs/ui/design-system.md)

La documentazione tecnica e `docs/README.md` sono scritti in inglese.

## Contributi e supporto

[Segnala un bug o proponi una funzione](https://github.com/krchvl/glyphlet/issues/new/choose) oppure consulta le [pull request](https://github.com/krchvl/glyphlet/pulls). Per un problema indica la versione del browser, la direzione della lingua e una riproduzione minima. Usa un esempio pubblico o sintetico invece di contenuti privati.

Prima di contribuire leggi [AGENTS.md](AGENTS.md) e la documentazione pertinente. Mantieni le modifiche mirate, aggiungi test di regressione per le correzioni di comportamento ed esegui le verifiche adatte ai browser interessati.

## Licenza e attribuzione

Il codice proprio dell’applicazione Glyphlet è distribuito con [licenza MIT](LICENSE), salvo diversa indicazione in un file. I componenti di terze parti mantengono le rispettive licenze: Bergamot e i modelli di traduzione Mozilla scaricati sono coperti da MPL-2.0; le dipendenze incluse comprendono componenti con licenza MIT, Apache-2.0 e OFL.

Vedi le [note sulle terze parti](THIRD_PARTY_NOTICES.md), i [testi delle licenze](LICENSES/) e i [requisiti di licenza](docs/license.md). Le build includono un inventario generato delle dipendenze e i testi integrali delle licenze delle dipendenze incluse. Glyphlet non è affiliato a Mozilla né approvato da Mozilla.
