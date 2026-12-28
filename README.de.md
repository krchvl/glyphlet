<div align="center">

<img src="src/assets/brand/glyphlet-icon-light-vector.svg" alt="Glyphlet-Logo" width="76" />

# Glyphlet

**Privates Übersetzen. Direkt dort, wo Sie lesen.**

Webseiten und Text werden auf Ihrem Gerät übersetzt. Kein Konto. Kein API-Schlüssel für die Übersetzung.

[![Status: Preview](https://img.shields.io/badge/status-preview-64748B?style=flat-square)](#installation)
[![Chrome 127+](https://img.shields.io/badge/Chrome-127%2B-4285F4?style=flat-square&logo=googlechrome&logoColor=white)](docs/compatibility.md)
[![Firefox Desktop 149+](https://img.shields.io/badge/Firefox-149%2B-FF7139?style=flat-square&logo=firefoxbrowser&logoColor=white)](docs/compatibility.md)
[![Translation: On device](https://img.shields.io/badge/translation-on_device-4D4CEB?style=flat-square)](#datenschutz-und-sicherheit)

[English](README.md) · **Deutsch** · [Español](README.es.md) · [Français](README.fr.md) · [Italiano](README.it.md) · [简体中文](README.zh-CN.md)

Übersetzt sind die Abschnitte für Anwender. Entwicklung, Prüfbefehle und Architektur stehen nur im [englischen README](README.md).

</div>

## Übersetzen im Popup

Wählen Sie ein Sprachpaar, tippen oder fügen Sie Text ein und lesen Sie die Übersetzung Seite an Seite. Tauschen Sie die Richtung, wenn sich das Gespräch dreht.

<p align="center">
  <img src="docs/media/text-translation.gif" alt="Tatsächliches Glyphlet-Popup: englischen Text eingeben, Spanisch erhalten, Sprachen tauschen und einen neuen spanischen Satz ins Englische übersetzen" width="504" />
</p>

<p align="center">
  <sub>Englisch → Spanisch → Englisch · Echte lokale Übersetzung · Bis zu 5.000 Zeichen</sub>
</p>

## Die ganze Seite übersetzen

Übersetzen Sie geeignete Seiteninhalte direkt vor Ort, behalten Sie unterstützte Links und Inline-Formatierung und kehren Sie mit **Original wiederherstellen** zurück.

![Eine englische Seite wird ins Spanische übersetzt und die Originalseite wiederhergestellt](docs/media/page-translation.gif)

<details>
<summary>Übersetzte Seite als Standbild anzeigen</summary>

![Eine von Englisch nach Spanisch übersetzte Seite neben Glyphlets Seitensteuerung](docs/media/page-translation.png)

</details>

## Ihr Design, Ihr Arbeitsbereich

Derselbe kompakte Arbeitsbereich in **System**, **Hell** und **Dunkel**, mit durchsuchbarer Sprachauswahl und Kopiersteuerung in Reichweite.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/popup-dark.png" />
    <img src="docs/media/popup-light.png" alt="Glyphlets kompakter Textübersetzer mit Englisch und Spanisch nebeneinander im bevorzugten Design" width="460" />
  </picture>
</p>

<p align="center">
  <sub><a href="docs/media/popup-light.png">Hell ansehen</a> · <a href="docs/media/popup-dark.png">Dunkel ansehen</a> · <a href="docs/media/README.md">Über die Aufnahmen</a></sub>
</p>

### Seitenübersetzung in Reichweite

Das kompakte Angebot **„Diese Seite übersetzen?“** liegt über dem Textübersetzer. Öffnen Sie es, um die Sprachen der Seite zu wählen, die Übersetzung zu starten und automatische Übersetzung sowie Angebote für die Website einzustellen.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/popup-offer-dark.png" />
    <img src="docs/media/popup-offer-light.png" alt="Glyphlets Textübersetzer mit dem kompakten Angebot zum Übersetzen der Seite und der Richtung Englisch nach Spanisch darüber" width="420" />
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/popup-page-controls-dark.png" />
    <img src="docs/media/popup-page-controls-light.png" alt="Ausgeklappte Seitenübersetzung mit Ausgangs- und Zielsprache, Schaltfläche zum Übersetzen der Seite, automatischer Website-Übersetzung und Angebotseinstellungen" width="420" />
  </picture>
</p>

<p align="center">
  <sub>Angebot: <a href="docs/media/popup-offer-light.png">hell</a> / <a href="docs/media/popup-offer-dark.png">dunkel</a> · Seitensteuerung: <a href="docs/media/popup-page-controls-light.png">hell</a> / <a href="docs/media/popup-page-controls-dark.png">dunkel</a></sub>
</p>

## Für den Alltag gemacht

| Lokal von Grund auf                                                                                          | Vertraute Seiten                                                                                                    | Persönliche Einstellungen                                                                                                     |
| :----------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------ | :---------------------------------------------------------------------------------------------------------------------------- |
| Bergamot läuft auf Ihrem Gerät. Heruntergeladene Sprachressourcen werden für spätere Übersetzungen wiederverwendet. | Vor Ort übersetzen, die unterstützte Seitenstruktur erhalten und das Original bei Bedarf wiederherstellen.          | Sprachpaare speichern, Websites automatisch übersetzen und festlegen, welche Websites und Sprachen Übersetzungen anbieten.     |

Integrierte Wörterbücher und eigene gespeicherte Wendungen halten Übersetzungen ganzer Sätze oder Segmente konsistent. Sprachressourcen werden bei der ersten Übersetzungsanfrage heruntergeladen; das Ändern einer Einstellung startet keinen Download. Verfügbare Richtungen stammen aus dem mitgelieferten Katalog, und einige nutzen eine Zwischensprache.

Die Oberfläche folgt standardmäßig der Browsersprache (Englisch, Russisch, Deutsch, Spanisch, Französisch, Italienisch oder vereinfachtes Chinesisch) und lässt sich in den Einstellungen ändern; Übersetzungssprachen werden getrennt im Popup gewählt.

---

## Installation

Glyphlet befindet sich in der Vorschau. Bauen Sie den aktuellen Quellcode, um die hier beschriebene Version auszuprobieren.

**Voraussetzungen:** Node.js >= 22.15.0 und pnpm 12.16.1, wie in [package.json](package.json) festgelegt. Installieren Sie Abhängigkeiten und führen Sie Projektskripte mit pnpm aus.

```sh
git clone https://github.com/krchvl/glyphlet.git
cd glyphlet
pnpm install --frozen-lockfile
```

### Chrome / Chromium

```sh
pnpm build
```

1. Öffnen Sie `chrome://extensions` und aktivieren Sie den **Entwicklermodus**.
2. Wählen Sie **Entpackte Erweiterung laden** und `.output/chrome-mv3`.
3. Heften Sie Glyphlet an, öffnen Sie eine Webseite und wählen Sie ein Sprachpaar im Popup.

### Firefox für Desktop

```sh
pnpm build:firefox
```

1. Öffnen Sie `about:debugging#/runtime/this-firefox`.
2. Wählen Sie **Temporäres Add-on laden** und `.output/firefox-mv3/manifest.json`.
3. Gewähren Sie der Erweiterung Zugriff auf die Seiten, die Sie übersetzen möchten.

Temporäre Add-ons in Firefox werden beim Neustart des Browsers entfernt. Die konfigurierten Mindestversionen sind Chrome 127 und Firefox Desktop 149; Details zur Laufzeit und Einschränkungen stehen unter [Browserkompatibilität](docs/compatibility.md).

Produktionsbuilds laden und prüfen die festgeschriebenen Engine-Dateien automatisch per Hash. Für den ersten Download der Ressourcen eines Sprachpaars ist ebenfalls eine Netzwerkverbindung nötig.

## Datenschutz und Sicherheit

- **Lokale Übersetzung:** Seiteninhalte, getippter Text und Wörterbuchwendungen werden auf Ihrem Gerät verarbeitet, ohne externen Übersetzungs-API-Dienst.
- **Geprüfte Ressourcen:** Sprachdaten werden vom im Katalog konfigurierten Mozilla-CDN heruntergeladen. Bei der Installation werden Dateigrößen und SHA-256-Hashes geprüft. Ausführbarer Engine-Code ist mit der Erweiterung verpackt.
- **Lokaler Speicher:** Einstellungen sowie der zuletzt getippte Text und das letzte erfolgreiche Ergebnis liegen in `storage.local`; Sprachdateien und Wörterbücher in IndexedDB. Die Datenschutzeinstellungen erlauben das Löschen von gespeichertem Text und Seitenübersetzungsentscheidungen.
- **Ausdrücklicher Browserzugriff:** HTTP/HTTPS-Hostzugriff ermöglicht die Seitenübersetzung; die Frame-Navigation nutzt `webNavigation`. Chromium nutzt zusätzlich ein Offscreen-Dokument und eine CDN-spezifische Regel für Anforderungsheader.
- **Behandlung nicht vertrauenswürdiger Inhalte:** Laufzeitnachrichten werden validiert, übersetztes HTML nutzt eine strenge Positivliste, und die ursprüngliche DOM-Struktur bleibt für die Wiederherstellung erhalten.

Implementierungsdetails: [Sicherheitsmodell](docs/security.md), [Browserberechtigungen](docs/compatibility.md) und [Modelllebenszyklus](docs/models.md).

<details>
<summary>Browsereinschränkungen und aktueller Umfang</summary>

Glyphlet übersetzt derzeit unterstützte HTML-Seiteninhalte und Text im Popup. Browserseiten, Erweiterungs-Store-Seiten und integrierte PDF-Ansichten sind eingeschränkt. Komplexe Seitenblöcke können in der Originalsprache bleiben, wenn eine sichere Wiederherstellung nicht möglich ist.

Sprachvorschläge für Seiten nutzen die deklarierte Dokumentsprache. Wörterbuchersetzungen erfordern eine eindeutige Übereinstimmung mit dem ganzen Segment oder Satz; Teilbegriffe in längeren Sätzen und HTML-Segmenten werden nicht ersetzt.

Übersetzungsqualität, Geschwindigkeit und Speicherbedarf hängen von den Sprachressourcen, der Hardware und der Seitenstruktur ab. Prüfumfang und offene Arbeit: [Projektstatus](PROJECT_STATE.md) und [technische Risiken](docs/technical-risks.md).

</details>

## Dokumentation

[Dokumentationsindex](docs/README.md) · [Glyphlet verwenden](docs/usage.md)

[Projektstatus](PROJECT_STATE.md) · [Architektur](docs/architecture.md) · [Browserunterstützung](docs/compatibility.md) · [Designsystem der Oberfläche](docs/ui/design-system.md)

Die technische Dokumentation und `docs/README.md` sind auf Englisch geschrieben.

## Mitwirken und Support

[Melden Sie einen Fehler oder schlagen Sie eine Funktion vor](https://github.com/krchvl/glyphlet/issues/new/choose) oder sehen Sie sich [Pull Requests](https://github.com/krchvl/glyphlet/pulls) an. Nennen Sie bei Problemen die Browserversion, die Sprachrichtung und eine minimale Reproduktion. Verwenden Sie ein öffentliches oder künstliches Beispiel statt privater Seiteninhalte.

Lesen Sie vor Änderungen [AGENTS.md](AGENTS.md) und die passende Dokumentation. Halten Sie Änderungen fokussiert, ergänzen Sie Regressionstests für Verhaltenskorrekturen und führen Sie die Prüfungen für die betroffenen Browserziele aus.

## Lizenz und Zuordnung

Glyphlets eigener Anwendungscode steht unter der [MIT-Lizenz](LICENSE), sofern eine Datei nichts anderes angibt. Drittanbieterkomponenten behalten ihre Lizenzen: Bergamot und die heruntergeladenen Mozilla-Übersetzungsmodelle unter MPL-2.0; mitgelieferte Abhängigkeiten umfassen Komponenten unter MIT, Apache-2.0 und OFL.

Siehe [Hinweise zu Drittanbietern](THIRD_PARTY_NOTICES.md), [Lizenztexte](LICENSES/) und [Lizenzanforderungen](docs/license.md). Builds enthalten ein generiertes Abhängigkeitsverzeichnis und die vollständigen Lizenztexte der mitgelieferten Abhängigkeiten. Glyphlet ist weder mit Mozilla verbunden noch von Mozilla unterstützt.
