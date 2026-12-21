# Hardware-Test vor 1.0.0

**Ergebnis 21.12.2026:** bestanden, alles funktioniert (Grundlage für 1.0.0).
Für spätere Versionen mit neuer Hardware erneut durchgehen.

Ziel: einmal mit echtem Trainer, HR-Gurt und Zwift Click durch alles, was
bisher nur mit dem Mock lief. Dauer etwa 60 Minuten, davon 40 auf dem Rad.
Chrome oder Edge, https://zwoft.startlist.eu/ (ohne `?mock=1`).

Was auffällt, mit Uhrzeit notieren; die Fahrt danach als FIT sichern
(Summary → FIT), damit sich Werte nachrechnen lassen.

## 1. Koppeln (5 min, vom Rad aus)

1. `debug.html` öffnen, Trainer, HR-Gurt und Click koppeln: kommen Watt,
   Kadenz und Puls an, reagiert der Click?
2. Zurück zur Startseite, START, DEVICES: dieselben Geräte im Cart koppeln.
3. Seite neu laden: verbinden sich alle drei ohne Auswahl-Dialog wieder?

## 2. Solofahrt (15 min, SUMMIT STEPS oder QUARRY HILL)

1. Flach: fühlt sich der Widerstand bei 20–30 km/h normal an?
   (Sonst: Einstellung DIFFICULTY % oder Referenz-CdA in `src/physics/`.)
2. Anstieg: wird es weich schwerer, ohne Sprung an der Kuppe
   (höchstens 1,5 %/s)? Passen Anzeige-% und Gefühl?
3. Schalten mit dem Click: jeder Gang spürbar, keine Gänge verschluckt?
4. Abfahrt: Rollt der Trainer leicht, ohne zu ruckeln?
5. RPE unten rechts (Seite HR): steigt es mit dem Puls plausibel
   (locker 2–4, hart 7–9)?

## 3. Workout / ERG (10 min)

1. Einstellung TRAINER auf ERG, ein Workout mit Intervallen starten: springt die Leistung auf das Ziel,
   auch beim Wechsel der Kadenz?
2. Rampentest kurz anfahren und abbrechen: steigt die Last pro Minute?

## 4. Rennen (10 min, QUICK RACE)

1. Items (V/Click Z): spürt man BOOST, Gegenwind, Platten am Trainer?
2. Pumpspiel und Schlauchwurf: per Click gut zu treffen?
3. Bots: bleiben sie bei voller Anstrengung und beim Nachlassen dran?

## 5. Abbrüche (5 min)

1. Mitten in der Fahrt den HR-Gurt abnehmen oder den Trainer kurz
   stromlos machen: erscheint „CONNECTING…“, kommt er von selbst zurück?
2. WLAN kurz aus im Rennen: Rückkehr auf denselben Platz?

## 6. Danach (5 min)

1. FIT bei Garmin Connect hochladen: Strecke, Watt, Puls, Runden da?
2. STRAVA aus der Summary: Upload mit deinem Konto und Bild über PICTURE.
3. Notizen an Claude geben: daraus wird der Feinschliff für 1.0.0.
