# PILOT — Fase 3: webinterface

Status: **gebouwd** · 30-11-2026 · versie 0.3.0

De webinterface is een React-app (`ui/`, TypeScript + Vite) in de PILOT-huisstijl, gebaseerd
op de goedgekeurde mockup in `branding/mockup`. De engine serveert de app zelf op poort 8080;
er is geen aparte webserver nodig.

## Schermen

Menu links, gegroepeerd in **Uitzending** en **Systeem**. Onderaan het menu de ON AIR-status
en de knop **Info & updates** met het versienummer.

| Scherm | Inhoud |
|---|---|
| **Dashboard** | Signaalketen (live, klik op een stap opent de instellingen), piekdeviatie- en MPX-powermeter met rode limiet, LUFS momentaan/kort/geïntegreerd, beveiliging (BS.412, composietlimiter, harde clips), MPX-spectrum 0–80 kHz, niveaumeters in/uit + AGC/limiter, luidheidsverloop 60 s, RDS-display |
| **Invoer** | Hoofdstream, back-upstream, terugvalbestand, decoder, buffer, omschakeltijd, invoertrim; live status (bron, codec, buffer, klokafwijking, fouten) en invoermeters |
| **Processing** | Bypass, presets (laden, opslaan, verwijderen), AGC, pre-emfase 50/75 µs/uit, limiter, eindclipper, 5-bands compressor met kantelfrequenties en live reductie per band |
| **Stereo & MPX** | Stereo/mono, pilotniveau en -fase, maximale deviatie (≤ 75 kHz), MPX-power (≤ +3 dBr), BS.412 aan/uit, live deviatie- en powerbalk |
| **RDS / RDS2** | Ontvangervoorbeeld, PS, PI, PTY, TP/TA/M-S/CT, AF-lijst, vaste en dynamische RadioText met sjabloon, RadioText direct versturen, injectie, RDS2 |
| **Uitgangen** | Zendpad, MicroMPX-loopback, geluidskaart (MPX of audio), SDR, stream naar Icecast, elk met live status |
| **Activiteitenlog** | Elke wijziging, login en preset, met filter |
| **Account** | Wachtwoord wijzigen, uitloggen |

## Wijzigingen toepassen

Elk instellingenscherm werkt met een concept: zodra je iets verandert, verschijnt onderin een
balk met **Toepassen** en **Terugzetten**. Zet je **Live** aan, dan gaat elke wijziging na een
fractie van een seconde direct de lucht in (handig bij het afregelen van de processing op het
gehoor). De keuze voor Live onthoudt de browser.

Waarden buiten het toegestane bereik worden door de engine begrensd; je krijgt dan een melding
met de aangepaste velden. De limieten 75 kHz en +3 dBr kunnen niet hoger worden gezet.

## Login

- Bij de eerste keer openen vraagt PILOT om een beheerdersaccount (gebruikersnaam en wachtwoord,
  minimaal 8 tekens). Daarna is dit scherm weg.
- Wachtwoorden staan als argon2id-hash in SQLite, sessies 30 dagen (HttpOnly-cookie).
- Wachtwoord wijzigen logt alle andere sessies uit.
- `PILOT_API_TOKEN` werkt nog steeds voor scripts (Bearer-token).

## Talen

Engels standaard, Nederlands via de EN/NL-knop rechtsboven (ook op het loginscherm). De keuze
wordt in de browser onthouden. Teksten staan in `ui/src/locales/en.json` en `nl.json`.

## Bouwen en installeren

`deploy/install.sh` installeert nu ook `nodejs` en `npm` uit Debian, bouwt de app (`npm ci`,
`npm run build`) en zet hem in `/usr/share/pilot/ui`. De lettertypen (Unbounded, Manrope,
JetBrains Mono) zitten in de build, dus de interface werkt ook zonder internet.

## Nog niet in deze fase (fase 4)

- Info & updates: controleren op updates, updaten en wisselen tussen productie en test vanuit
  de interface (de knop toont nu de versie, build, kanaal en systeemstatus).
- Mailserver (SMTP), back-ups (FTP/FTPS/SCP, volledig en incrementeel, herstellen).
- HTTPS op poort 443.
