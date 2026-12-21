# Zwoft – Projektplan

Stand: 05.12.2026 · Version des Plans: 0.1

Zwoft ist ein PICO-8-Indoor-Cycling-Spiel für den Browser. Man verbindet
Smart-Trainer und Sensoren über Web Bluetooth und fährt allein, in offenen
Gruppenausfahrten oder in Arcade-Rundkursrennen (CRIT) mit Power-ups –
zusammen mit anderen und mit Bots.

Stil: HUD-Aufbau gängiger Indoor-Cycling-Apps (Leistung oben, Fahrerliste
rechts, Höhenprofil unten), Pseudo-3D-Straße wie in pZwift und
Kart-Racer-Charme. **Welten, Strecken, Figuren, Grafik und Sounds sind
eigene Entwürfe**; keine Namen, Logos oder Assets anderer Spiele und Apps.

## 1. Entscheidungen

| Thema | Entscheidung |
|---|---|
| Hosting Client | Uberspace 8 (gleiche Maschine wie zwoft-api), rein statisch, HTTPS: `https://zwoft.startlist.eu/` (DNS-Wildcard `*.startlist.eu` bei INWX zeigt schon auf Uberspace; Dateien in `~/html/zwoft/`, `.htaccess` leitet nur diesen Host dorthin). Push auf `main` geht von selbst live: Release-Worker auf OCI (web.duees.de) prüft, Uberspace baut und schaltet um ([docs/deploy.md](docs/deploy.md)); GitHub nur für den Code. Bis 0.14.0: GitHub Pages `https://www.duees.de/zwoft/`. Repo `georgduees/zwoft`, öffentlich |
| Hilfsdienste | Uberspace 8 des Nutzers: Signaling, Lobby, Relay-Fallback, Strava-Token-Tausch. Öffentliche Dienste nur als Fallback. |
| Oberfläche | **komplett im PICO-8-Cart**; die HTML-Seite verbindet nur Sensoren und startet ins Cart |
| Sprache UI | Englisch |
| Browser-Code | TypeScript + Vite |
| Code-Basis | Zwoft-Carts, UI-Framework und JS-Module aus `../pZwift`, Item-/Bot-Logik aus `../pedal-rally` übernehmen und umbauen; die Quellprojekte bleiben unverändert |
| Lizenz | MIT; Mechaniken aus Kart-Racern wie SuperTuxKart nur als Idee, **kein GPL-Code** |
| Plattformen | Strava (Direkt-Upload über OAuth, Token-Tausch auf Uberspace), Garmin Connect (FIT-Import); FIT-Download immer |
| Versionierung | SemVer, git-flow (`main`, `develop`, `feature/*`, `release/*`, `hotfix/*`), Tags `vX.Y.Z` auf `main` |

## 2. Architektur

```text
┌──────────────── Browser (zwoft.startlist.eu) ───────────┐      ┌── Uberspace 8 ──┐
│ HTML-Startseite: Sensoren verbinden → "Ins Cart starten"│      │ Signaling (WS)  │
│                                                         │      │ Lobby-Ankündig. │
│ PICO-8-Carts: lobby / ride / summary (gesamte UI)       │      │ Relay-Fallback  │
│        ▲ GPIO 128 Byte: LIVE + MAILBOX ▼                │      │ Strava-OAuth    │
│ TypeScript-Host                                         │◄────►│                 │
│  ├ ble/      FTMS, Cycling Power, CSC, Herzfrequenz     │      └─────────────────┘
│  ├ physics/  Leistung→Geschwindigkeit, Windschatten     │             ▲
│  ├ race/     Strecke, Platzierung, Items, Bots, Phasen  │   WebRTC    │ Signaling
│  ├ net/      Net-Schnittstelle: WebRTC | BroadcastCh.   │◄──────────► andere Browser
│  ├ record/   1-Hz-Aufzeichnung, IndexedDB, Recovery     │
│  ├ export/   FIT, TCX, .zwo                             │
│  ├ share/    Teilen-Bilder (Canvas), Web Share API      │
│  └ bridge/   GPIO-Protokoll (Live + Mailbox)            │
└─────────────────────────────────────────────────────────┘
```

Grundsatz: **Das Cart zeigt an und nimmt Eingaben entgegen, der Host
rechnet.** Physik, Netzwerk, Bots, Items, Aufzeichnung und Export laufen in
TypeScript; so bleibt das Token-Budget der Carts (8192 Tokens, 15 360 Byte
komprimiert pro Cart) für Darstellung und Menüs frei.

### 2.1 Startseite und Fernsteuerung

- Startseite: Buttons „Trainer“, „Herzfrequenz“, optional „Kadenz/Power“,
  dann „Ins Cart starten“ (auch ohne Sensoren). Der Klick schaltet zugleich
  Vollbild ein.
- `…/#CODE` in der URL wird gelesen und an das Cart übergeben (Direktbeitritt).
- Das Cart steuert den Host über die Mailbox: Raum erstellen/beitreten,
  Lobby-Seiten, Export, Teilen, Link kopieren, Sensor neu verbinden,
  Trainer-Modus.
- Browser-Grenzen: Der Bluetooth-Auswahldialog wird vom Browser gezeichnet.
  Verbinden, Teilen und Zwischenablage brauchen eine Nutzer-Geste – das Cart
  löst den Befehl direkt nach einem Tastendruck aus, der Host ruft die
  Browser-Funktion innerhalb der Aktivierungsfrist auf. Gamepad-Tasten
  zählen nicht als Geste.
- Texteingabe (Name, Raumcode) im Cart über den PICO-8-Tastaturmodus
  (`poke(0x5f2d,1)`, `stat(31)`) oder Buchstabenwahl.
- QR-Code für Einladungen: Host erzeugt die Matrix, überträgt sie über die
  Mailbox, das Cart zeichnet sie.

### 2.2 GPIO-Protokoll (Entwurf, wird versioniert)

```text
0x00–0x3F  LIVE (jeder Frame)
           Leistung, Kadenz, HR, Geschwindigkeit, Steigung, Status,
           6–8 Fahrer-Snapshots (ID, Distanz, Spur, Art, Effekt, Trikot),
           Platz, Runde, Phase
0x40–0x7F  MAILBOX (Pakete mit Sequenznummer und Bestätigung)
           Cart→Host: CREATE_ROOM, JOIN, LOBBY_PAGE, EXPORT_FIT, SHARE,
                      COPY_LINK, RECONNECT, SET_TRAINER, …
           Host→Cart: ROOM_INFO, LOBBY_LIST, NAMES, QR, RESULTS, TOAST,
                      ACK/ERR
```

Byte-genaue Belegung: [docs/gpio.md](docs/gpio.md), umgesetzt in
`src/bridge/` und `cart/lib/bridge.lua`.

### 2.3 Carts

| Cart | Inhalt |
|---|---|
| `zwoft.p8` | Boot, Profil/Onboarding, Lobby, Räume, Training, Settings, Verlauf |
| `zwoft-ride.p8` | Straße, HUD, AUSFAHRT und CRIT, Pause |
| `zwoft-sum.p8` | Zusammenfassung, Ergebnisliste, Teilen/Export |

Gemeinsam: `cart/ui/*` (Atomic-Design-Framework aus pZwift),
`cart/lib/bridge.lua`, `cart/zwoft/common.lua`. Wechsel mit
`ui.load()` (Fade) und Parameterübergabe über `stat(6)`.

## 3. Spielmodi

### 3.1 Solo
Freie Fahrt oder Workout (ERG) auf einer Strecke, optional mit Bots als
Begleitern. Steigung wird im SIM-Modus an den Trainer gesendet.

### 3.2 AUSFAHRT (Gruppenfahrt, Simulation)
- Offen, beliebig viele Fahrer, Beitritt jederzeit (am Start oder bei einem
  Mitfahrer).
- Realistische Physik (W/kg), Windschatten, Steigung an den Trainer.
- Jeder rechnet seine eigene Physik und sendet seinen Zustand.
- Interest-Management: Fahrer in der Nähe (±300 m) mit 5 Hz, entfernte mit
  0,2–1 Hz. Ab vielen Teilnehmern Relay über Uberspace.
- Allein im Raum: Bots als Begleiter.

### 3.3 CRIT (Arcade-Rundkursrennen)
- **Raum = Rennen = Startfeld** fester Größe (8/12/16), Bots füllen bei
  jedem Start auf.
- Dauerschleife: AUFWÄRMEN → COUNTDOWN → RENNEN → ERGEBNIS → AUFWÄRMEN.
  Neue Rennen automatisch alle X Minuten oder per Host-Start.
- Beitritt während eines Rennens: Aufwärmen ohne Items und ohne Wertung,
  beim nächsten Start regulär im Feld.
- Fairness pro Raum: **ARCADE** (Leistung relativ zur eigenen FTP, Standard)
  oder **REAL** (W/kg).
- Host-Browser ist Schiedsrichter (Item-Boxen, Treffer, Runden, Platzierung,
  Bots), automatische Host-Wahl und Migration. Zufall über gemeinsamen Seed.
- Verbindungsabbruch: Fahrer wird zum Bot, bei Rückkehr wieder Mensch
  (in Rennen seit zwoft-api 0.11.0: 60 s weiter mit letztem Tempo, Rückkehr
  derselben Seite per JOIN-RESUME auf denselben Platz).
- Items auf Basis von pedal-rally (Reserve, Turbo, Feld ablegen, Platten,
  Service, Schutz, Windschatten), ergänzt um Kart-Racer-Mechaniken:
  Item-Gewichtung nach Platzierung, Windschatten-Boost, Start-Boost bei
  „GO“, „Gegenwind“ für den Führenden, sanftes, abschaltbares Aufholen.
- **Trainerwirkung:** Power-downs machen den Trainer kurz schwerer,
  Power-ups (Turbo) kurz leichter. Gedeckelt, pro Spieler abschaltbar,
  Watchdog setzt bei Abbruch zurück.
- Bots: Leistungsprofile (FTP/W/kg, Sprinter/Kletterer, W′bal-Ermüdung),
  Stufen grün/gelb/rot nach Feldstärke, Entscheidungen zu Items, Spur und
  Taktik.

### 3.3.1 Rennhandwerk (Platten in 0.10.0, Rest in 0.14.0)
Ziel: realistisch im Ablauf, spielerisch in der Bedienung (Kart-Racer-Gefühl).

- **PULL/BOOST** (in 0.9.0): Wer Windschatten gibt, bekommt die Hälfte der
  Watt gutgeschrieben, die der Hintermann spart; USE ohne Item = BOOST.
- **Platten = Reparatur statt Strafzeit:** Man steht, die Rolle wird
  leicht (gedeckelt, Watchdog). Fortschritt 0-100 %:
  - lockeres Treten auf der Stelle (Kurbelumdrehungen zählen, ~15 s mit
    Ersatzschlauch, ohne Trainer nur Pumpen);
  - **Pumpspiel** (Timing-Balken wie beim Angeln in Stardew Valley): ein
    Zeiger wandert, V/Click in der grünen Zone = Pumpstoß (+8 %, Mitte
    +12 %), daneben = Ventil verrutscht (−5 %, kurz Pause); geschickt
    ~6 s, ungeschickt länger als nur Treten;
  - **Helfen = Schlauch zuwerfen:** Wer vorbeifährt, muss nicht anhalten:
    beim Vorbeifahren (Fenster ~10 m vor bis 5 m hinter dem Fahrer mit
    Platten) erscheint ein Wurf-Timing (Click/V im richtigen Moment,
    „quittieren“). Getroffen: der andere hat einen Schlauch (schnell statt
    flicken), du verlierst deinen und bekommst PULL-Guthaben. Daneben: der
    Schlauch liegt auf der Straße, weg. Wer anhält (≤ 5 m, < 5 km/h),
    hilft zusätzlich beim Pumpen (+4 %/s).
  - Ohne Ersatzschlauch wird geflickt: doppelt so lange.
- **Ausrüstung am Start:** 1 Ersatzschlauch, 2 Flaschen, 2 Riegel.
  Dazu ein **ENERGY**-Balken für Menschen (W′-Modell wie bei den Bots,
  in ARCADE relativ zur eigenen FTP; leer = Spieltempo gedeckelt, nie
  der Trainer). Riegel: langsam viel Energie; Flasche: schnell wenig.
- **Nachschub:** einmal pro Runde Verpflegungszone auf der Flachen:
  Musette per Timing-Tastendruck greifen (verpasst = weg); das neutrale
  Service-Motorrad bringt einen Schlauch, wie SHIELD heute. Item-Boxen
  bleiben die Kart-Items.
- **Wertungen:** Zwischensprint und Bergwertung in bestimmten Runden,
  Punkte/Trikot im Ergebnis und auf der Zuschauerseite; Sprinter und
  Kletterer-Bots jagen „ihre“ Wertung.
- Grenze: Rennen laufen seit 0.11.0 im eigenen Race-Cart (545 Tokens
  frei); Inventar und ENERGY brauchen Anzeige-Logik im Host.

### 3.3.2 Spuren (in 0.12.0)
Drei Spuren wie in pZwift (`pzwift.p8`: Spur −1/0/+1, die Szene gleitet
mit). Ziel: nicht alle werden von allem getroffen; Ausweichen und
Windschatten werden Geschicklichkeit und Taktik.

- **Spurwechsel:** ←/→ im Race-Cart, langer Druck am Click. Die Spur
  geht über GPIO (Cart → Host) und im Netz über zwei Bits der Flags.
- **Reißnägel** liegen auf der Spur dessen, der sie wirft (eine Spur,
  nie alle). Getroffen wird nur, wer auf dieser Spur darüberfährt.
- **Ausweichspiel:** ~40 m vorher blinkt die belegte Spur rot, „TACKS!
  ← →“; rund 1,5 s, um auf eine freie Spur zu wechseln. Geschafft =
  kein Platten, „DODGE!“ und etwas PULL-Guthaben. So ist vorher klar, ob
  es dich trifft. Bots weichen je nach Stufe aus (ersetzt das heutige
  zufällige Ausweichen). SHIELD schützt weiter vor allem.
- **Windschatten nach Spur:** voll auf derselben Spur, halb auf der
  Nachbarspur, nichts zwei Spuren daneben. Hinterrad suchen oder zum
  Überholen herausziehen.
- **Anschieben** (Idee des Nutzers): Neben einem Fahrer auf der
  Nachbarspur (≤ 1,5 m) USE halten. Der Geschobene spart Watt (ein Teil
  deiner Leistung zieht ihn mit), du verlierst diesen Teil deiner
  eigenen Leistung, und beide können solange die Spur nicht wechseln
  (also auch keinen Reißnägeln ausweichen). Teamplay mit Preis, z. B.
  einen Fahrer nach dem Platten zurück ins Feld bringen. Bots schieben
  selten (Teamkollegen-Logik später).
- Ca. 150-250 Tokens im Race-Cart; der Schiedsrichter (rules/*.mjs)
  wertet Spuren, also gilt es für Bot-Rennen und Räume gleich.

### 3.3.3 Straße, Themen und Cups (in 0.14.0)
- **Straße aus pZwift** (`cart/proto/road.p8`, Code unter MIT
  übernommen, Herkunft im Kommentar): Strecken aus Stücken (Länge,
  Kurve, Steigung) als Byte-Liste im Map-Speicher, Landschaften
  (Dorf, See, Wald), Hügel, Kulisse aus 8×8-Kacheln. Der Straßenkern
  wird Engine des Race-Carts; Strecken sind Daten (`server/tracks.mjs`,
  im Cart ein Datenstring in `common.lua`: ein Token, gleich wie viele
  Strecken; Daten-Carts per `reload()` sind damit unnötig).
- **Lichtstimmungen** als Themen nur über die Palette: Mittag,
  Abendgold, Dämmerung, bedeckt, Nacht (Laternen, Lichtkegel).
- **Cups** wie bei Super Mario Kart: mehrere Strecken hintereinander,
  Punkte pro Rennen, im Solo Leben, BOT LEVEL als Klasse; die Sitzung
  (`Cup` über `CritCore`) liegt im JS, das Cart wechselt die Strecke
  ohne Neustart (TRACK-Nachricht).
- Verworfen: ein Cart pro Strecke und Daten-Carts (der Datenstring
  leistet dasselbe ohne Token-Kosten), Kettenabwurf als zweiter Defekt.

### 3.4 Räume und Lobby
- Jeder Raum hat einen Code (5–6 Zeichen ohne verwechselbare Zeichen),
  Beitritt über `…/zwoft/#K7F2Q`, QR-Code und „Link kopieren“.
- Öffentliche Räume erscheinen in der Lobby, private nur per Link.
- Räume bestehen, solange mindestens ein Fahrer darin ist.
- Lobby-Liste über Ankündigungen am Uberspace-Dienst (Fallback: Nostr).
  Lokal und in Tests: `BroadcastChannel`.

## 4. Aufzeichnung, Export, Teilen

- 1-Hz-Datenpunkte (Zeit, Leistung, Kadenz, HR, Geschwindigkeit, Distanz,
  Höhe, Steigung, Modus/Zielwatt, Intervall), Rohwerte.
- Laufende Sicherung in IndexedDB, Wiederaufnahme nach Absturz.
- Laps pro Workout-Intervall bzw. pro CRIT-Rennen; eine Datei pro Sitzung.
- Auswertung: Ø/Max-Leistung, NP, IF, TSS, kJ, kcal, Zonen, Bestwerte
  5 s / 1 min / 5 min / 20 min.
- Export: **FIT** (`sport=cycling`, `sub_sport=virtual_activity`), TCX,
  `.zwo`; keine GPS-Koordinaten.
- Strava: Direkt-Upload (OAuth, Token-Tausch auf Uberspace). Garmin Connect:
  FIT-Import von Hand.
- Teilen-Bilder im Pixel-Stil per Canvas: 1080×1080, 1080×1920, transparentes
  Overlay; Web Share API oder Download.
- Fahrtenliste lokal, Backup als Datei.

## 5. Teilbarkeit (OpenGraph)

- Build setzt Meta- und OG-Tags fest ins HTML: `og:title`, `og:description`,
  `og:type`, `og:url`, `og:image` (absolut, 1200×630), `og:image:alt`,
  `og:site_name`, `og:locale`, `twitter:card=summary_large_image`,
  `description`, `theme-color`, Favicon, optional JSON-LD.
- OG-Bilder aus Cart-Screenshots (pixelgenau skaliert, mit Rahmen).
- Statische Unterseiten pro Strecke/Welt mit eigenem OG-Bild.
- Raum-Links (`#CODE`) zeigen die allgemeine Vorschau.
- PWA: Manifest + Service Worker (installierbar, offline).

## 6. Werkzeuge

| Bereich | Werkzeug |
|---|---|
| Build | Vite + TypeScript; Skript für PICO-8-Export (lokal), OG-Einbau, OG-Bilder |
| Tests | Vitest (Protokoll, Physik, Rennsimulation mit Seed), Playwright (Bluetooth-Mock, Multiplayer mit zwei Kontexten), native PICO-8-Tests |
| CI/CD | Ohne GitHub Actions: Release-Worker auf OCI (Typprüfung, Unit, E2E), Build und Umschalten auf Uberspace mit Rückweg ([docs/deploy.md](docs/deploy.md)). PICO-8-Exporte werden lokal erzeugt und committet. |
| Server | kleiner Node-Dienst auf Uberspace 8 (separater Ordner `services/`) |

## 7. Meilensteine

| Version | Meilenstein | Ergebnis |
|---|---|---|
| 0.1.0 | **M0 Fundament**: Vite/TS, Carts und Module übernommen, GPIO-Protokoll v1, Startseite, Build mit OG-Tags, Tests, Bluetooth-Mock | `npm run dev` startet Startseite + Cart |
| 0.2.0 | **M1a Steuerung & Stil**: Demake-Stil (Zwift-artige UI/Farben, eigene Assets), Zwift Click als Eingabe, automatisches Wiederverbinden, Koppeln im Cart, virtuelles Schalten | Solofahrt mit Click und Trainer |
| 0.3.0 | **M1b Solo komplett**: Physik im Host, Aufzeichnung + Recovery, Auswertung, FIT/TCX, Teilen-Bild 1080×1080 | komplette Solofahrt |
| 0.4.0 | **M1.5 Teilen & Plattformen**: Fahrtenliste, Dashboard-Seite und -Bild, Live-Bilder mit GIF-Zeitraffer, Strava-Upload (Uberspace), PWA | teilbar und online |
| 0.5.0 | **M2 AUSFAHRT**: Net-Schicht (austauschbarer Transport), Räume per WebSocket-Relay auf Uberspace, `#CODE` und Join-Links mit OG-Vorschau, Windschatten, Interest-Management, Lobby | gemeinsames Fahren |
| 0.6.0 | **M2.5 Realismus & HUD**: Tempo, Schalten und Kadenz realistisch, Gänge wirken aufs Tempo, Begleiter in Solofahrten, Zwift-artiges HUD nach HUD-Spezifikation, Landschaft | Solofahrt fühlt sich echt an |
| 0.7.0 | **M3 CRIT**: Rennphasen, Items, Bots, ARCADE/REAL, Trainereffekte, Laps pro Rennen | Arcade-Rennen |
| 0.8.0 | **M3.5 Zuschauen**: Live-Seite `watch.html` für Räume und Rennen (Strecke mit allen Fahrern, Rangliste, Phase, Ergebnis), Zuschauer unsichtbar im Raum | Rennen online verfolgen |
| 0.9.0 | **M4 Events**: Fahrplan (JSON), Startblöcke, Ergebnisse teilen | Abendrennen |
| 0.10.0 | Platten: Reparatur, Pumpspiel, Schlauch zuwerfen | Rennhandwerk |
| 0.11.0 | Struktur: Regeln als Module, gemeinsamer Renn-Kern für Host und Server, Strecken als Daten, eigenes Race-Cart | bereit für Cups |
| 0.12.0 | Spuren: Ausweichspiel, Windschatten nach Spur, Anschieben (3.3.2) | Geschicklichkeit |
| 0.13.0 | Straße aus pZwift, Lichtstimmungen, Cups (3.3.3); mit 0.14.0 veröffentlicht | Grand Prix |
| 0.14.0 | Ausrüstung, ENERGY, Verpflegung, Wertungen (3.3.1) | Rennhandwerk komplett |
| 0.15.0–0.39.0 | Feinschliff ohne Hardware: Ersteinrichtung, Rampentest, Grafik (Licht, Sonne, Partikel, Podest, Skylines, kippender Horizont, Straßenband, Schnee), drei Cups mit gemischten Punkten, QUICK RACE, RPE, Bots nach Anstrengung, Anstiegs-Hinweise, Strava-Bild | spielbar und schön |
| 1.0.0 | **M5 Stabil**: Tests mit echter Hardware, Verbindungsabbrüche, Feinschliff | erste stabile Version (21.12.2026) |

**Stand 20.12.2026:** M0 als **0.1.0**, M1a als **0.2.0**, M1b als
**0.3.0**, M1.5 als **0.4.0**, M2 als **0.5.0**, M2.5 als **0.6.0** und M3 als **0.7.0** veröffentlicht
(REAL-Fairness, FIT-Laps pro Rennen und sichtbare Reißnägel kamen mit **0.7.1** dazu; M3 damit komplett; CRIT-Räume mit zwei Browsern live gegen zwoft-api 0.3.2 geprüft, Rennende-Fix in **0.7.2**); Zuschauen (M3.5) als **0.8.0** und Events (M4, mit Bot-Typen und PULL/BOOST) als **0.9.0** veröffentlicht (Event live gegen zwoft-api 0.4.0 geprüft); Platten-Reparatur mit Pumpspiel und Schlauchwurf als **0.10.0** (live gegen zwoft-api 0.6.1 geprüft); der Umbau mit eigenem Race-Cart als **0.11.0**; Spuren mit Ausweichen und Anschieben als **0.12.0**; Hotfixes **0.12.2** (Speicherplätze) und **0.12.3** (E2E-Test); Straße/Cups (geplant als 0.13.0) und Rennhandwerk zusammen als **0.14.0** veröffentlicht (Pseudo-3D-Straße, Lichtstimmungen, Cups mit Bots und in Räumen, drei neue Rundkurse, ENERGY, Verpflegungszone, Sprint- und Bergwertung mit Trikots, Service-Motorrad; Cup-Räume live gegen zwoft-api 0.10.0 geprüft); Gummiband gegen Bots, Wiederverbinden im Rennen, neue Adresse zwoft.startlist.eu und Deploy ohne GitHub (OCI-Worker + Uberspace) als **0.15.0**; QUICK RACE, Sitzplatz auch in Gruppenfahrten und schnelleres Erkennen stiller Abbrüche als **0.16.0** (zwoft-api 0.12.0); als Nächstes 1.0.0 (M1 wurde in M1a/M1b
geteilt; 0.3.0 enthält zusätzlich die Hardware-Debug-Seite). Strava-Upload
mit echtem Konto verifiziert. Die Join-Links mit OG-Vorschau sind zu 0.5.0
gewandert, weil sie Räume brauchen. Offen: Test mit echtem Trainer,
Feinabstimmung von virtuellem Schalten, Referenz-CdA und Trainer-
Schwierigkeit, Upload-Test bei Garmin Connect. M2 nutzt statt WebRTC mit
Host-Wahl ein WebSocket-Relay (der Server ist der Raum); WebRTC kann für
CRIT als weiterer Transport dazukommen. Gruppenfahrt mit zwei Browsern über
den echten Server getestet, noch nicht mit echter Hardware.

Jeder Meilenstein: `feature/*`-Branches → `develop`, danach
`release/X.Y.0` → `main` mit Tag, Eintrag im CHANGELOG.

## 8. Offene Punkte und Prüfaufgaben

Erledigt: Uberspace-Dienste (zwoft-api, WebSocket-Relay, Strava-Token-Tausch),
eigener FIT-Encoder, Strava-Upload mit echtem Konto, Deploy ohne GitHub
(OCI-Worker + Uberspace, Rückweg getestet am 20.12.2026). WebRTC/Trystero
und Nostr sind nicht nötig, solange das Relay trägt.

**Stand 21.12.2026:** Alle Schritte erledigt. Der Hardware-Test nach
[docs/hardware-test.md](docs/hardware-test.md) hat mit echtem Trainer,
HR-Gurt und Zwift Click funktioniert; veröffentlicht als **1.0.0**
(zwoft-api 0.14.0).

Nächste Schritte (Stand 20.12.2026, Reihenfolge mit dem Nutzer abgestimmt):

1. Optik-Fehler: Namen der Bots überlagern sich, „X RIDES“ überdeckt die
   Tab-Leiste; Debug-Overlay für `stat(1)`/`stat(0)` zum Messen.
2. Tokens freimachen: erledigt (0.20.0–0.21.0), Renn-Cart mit 738 freien
   Tokens statt 173 (Tree-Shaker, Logik in den Browser).
3. Grafik: Spritesheets pro Strecke/Thema aus Daten-Carts (`reload()`),
   Trikotfarben und Tretphasen für Bots, Schatten, Banner, Zuschauer,
   Parallaxe, Wetter. Erledigt: Itemboxen und Zuschauer als Sprites
   (0.19.0), ferner Dunst-Bergkamm, kein Sprite-Rauschen am Horizont
   (0.22.1), Sonne/Mond/Lens-Flare, Partikel, Konfetti, Wackeln und
   Hitstop, Seiten-Slide, rollende Watt (0.24.0), Konturen, Sprite-Wolken, Fahrer auf dem
   Profil, LEVEL UP (0.25.0), Siegerpodest, Hügel im Menü, Zielbogen
   und Reißzwecken als Sprites (0.26.0). Tretphasen, Schatten, Helme je Bot waren schon da.
4. Benutzerführung wie Zwift: erledigt sind Ersteinrichtung (YOUR RIDER,
   0.18.0), Hinweis bei Verbindungsverlust (0.18.0) und FTP aus dem
   Rampentest (0.19.0), Zusammenfassung mit FIT/STRAVA/DONE (0.22.0),
   Settings gruppiert in PROFILE/RIDE/DISPLAY (0.22.0). Schritt erledigt.
5. Realismus: erledigt in 0.21.0 sind Rollwiderstand je Untergrund, Wind je
   Abschnitt (Physik und Trainer per FTMS) und weichere Steigung an Kuppen
   (höchstens 1,5 %/s). Echte NP und W'bal nach Skiba kamen mit 0.20.0, die
   Logik liegt im Browser (STATS, CHART, Demo-Fahrer). Bewusst gestrichen:
   Bremsen in Kurven und auf Abfahrten (Zwift bremst auch nicht, der Host
   kennt die Kurven nicht, auf dem Trainer fühlte es sich wie Tempoverlust
   ohne Grund an).
5b. Cups wie im Kart-Racer (Wunsch 20.12.2026): drei Cups mit je vier
   Rundkursen, Rennen etwa 5 Minuten, Cup 20-25 Minuten, flach / wellig /
   hügelig mit höchstens 2 / 4,5 / 6,5 % (0.29.0).
6. Zum Schluss: Tests mit echter Hardware, Upload bei Garmin Connect,
   dann 1.0.0.

Noch zu prüfen: Wiederverbinden nach Neuladen über `getDevices()` (0.23.0)
mit echten Sensoren. Gepflegt wird nur zwoft.startlist.eu; die alte
Adresse www.duees.de/zwoft (GitHub Pages, 0.12.1) bleibt bewusst liegen.
