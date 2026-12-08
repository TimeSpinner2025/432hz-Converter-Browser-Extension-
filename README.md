# 432Hz Audio Converter

Chrome-Erweiterung, die den Ton im Browser in Echtzeit von 440 Hz auf 432 Hz (oder 528 Hz bzw. eine freie Frequenz) umstimmt. Gedacht vor allem für YouTube, funktioniert aber auf jeder Seite mit `<audio>`/`<video>`. Lokale Dateien lassen sich über einen eingebauten Player abspielen.

Kostenlos, ohne Konto, ohne Datenübertragung: Alles läuft lokal im Browser.

## Funktionen

- Presets: 432 Hz, 528 Hz, 440 Hz (= unverändert) und ein freier Regler (400–480 Hz)
- Ein-/Ausschalter, Änderungen wirken sofort in allen offenen Tabs
- Eingebauter Player für lokale Audio- und Videodateien (Popup → „Lokale Datei öffnen“)
- Stabil auf YouTube: Der Pitch-Shift passiert im Audiograph, nicht über `playbackRate` (das YouTube ständig zurücksetzt)

## Installation (Entwicklermodus)

1. Repository herunterladen (grüner Button „Code“ → „Download ZIP“) oder ein Release-ZIP nehmen und entpacken
2. In Chrome `chrome://extensions` öffnen
3. Oben rechts **Entwicklermodus** einschalten
4. **Entpackte Erweiterung laden** und den entpackten Ordner wählen (den, in dem `manifest.json` liegt)

Funktioniert auch in anderen Chromium-Browsern (Edge, Brave, …).

## Binaural-Generator

Eigene Seite (Popup → „Binaural-Generator öffnen“), völlig getrennt vom 432-Hz-Konverter: eigener AudioContext, eigene Einstellungen. Links läuft ein Trägerton, rechts Träger + Beat-Frequenz. Presets nach EEG-Band (Delta, Theta, Alpha, Beta), Regler für Beat, Träger und Lautstärke, Timer. **Nur mit Kopfhörern.** Die Wirkung von Binaural Beats ist wissenschaftlich uneinheitlich; das Feature ist zum Ausprobieren gedacht und macht keine Heilversprechen.

## So funktioniert es

Das Audio des Medien-Elements wird über die Web Audio API in einen `AudioWorklet` (`resampler-worklet.js`) geleitet. Dort wird es mit einem Windowed-Sinc-Polyphase-Interpolator (64 Phasen, 16 Taps) um den Faktor `ratio = Frequenz / 440` neu abgetastet. Die Tonhöhe ändert sich dadurch, `playbackRate` bleibt unangetastet.

Weil dabei auch das Tempo mitläuft, gibt es einen Puffer zwischen Eingang und Ausgang:

- **ratio < 1 (z. B. 432 Hz):** Der Ton läuft etwa 1,8 % langsamer als das Bild, die Verzögerung wächst. Bei etwa 2 s springt der Lesezeiger per Cosinus-Crossfade nach vorn.
- **ratio > 1 (z. B. 528 Hz):** Der Puffer läuft leer, der Lesezeiger springt kurz zurück und wiederholt ein Stück.
- Alle Sprünge werden per Kreuzkorrelation (±128 Samples) auf die passende Wellenform ausgerichtet.
- Bei Pause, Seek und Quellenwechsel schickt `content.js` eine `flush`-Nachricht, damit kein alter Ton nachläuft.

Ein Tempo-Ausgleich per SoundTouch/WSOLA wurde ausprobiert und wieder verworfen (hörbares Vibrato bei gehaltenen Tönen).

## Bekannte Einschränkungen

- Bei 432 Hz läuft der Ton ca. 1,8 % langsamer, die Synchronität zum Bild wird regelmäßig per Sprung nachgezogen (dabei fehlen kurz bis zu ~2 s Ton)
- Bei Werten über 440 Hz (z. B. 528 Hz) klingen die Wiederholungen hörbar weniger sauber
- Medien von fremden Servern ohne CORS-Freigabe bleiben stumm (Browser-Einschränkung bei `createMediaElementSource`)
- Seiten, die selbst schon ein `createMediaElementSource` auf dasselbe Element gesetzt haben, lassen sich nicht umstimmen

## Dateien

| Datei | Aufgabe |
|---|---|
| `manifest.json` | Manifest V3 |
| `content.js` | Findet `<audio>`/`<video>`, hängt den Worklet ein, reagiert auf Einstellungen und Pause/Seek |
| `resampler-worklet.js` | Die eigentliche Signalverarbeitung |
| `popup.html` / `popup.js` | Bedienoberfläche |
| `player.html` / `player.js` | Player für lokale Dateien |
| `binaural.html` / `binaural.js` | Eigenständiger Binaural-Beat-Generator (getrennt vom Konverter) |
| `CHANGELOG.txt` | Versionsgeschichte |

## Mitmachen

Fehler, Ideen und Pull Requests sind willkommen. Besonders interessant:

- Einen Tempo-Ausgleich ohne Vibrato-Artefakte
- Sprünge bevorzugt in leise Stellen legen
- Firefox-Port

Bitte bei Fehlern angeben: Browser-Version, Seite (z. B. YouTube), gewählte Frequenz und was zu hören ist.

## Lizenz

[MIT](LICENSE)
