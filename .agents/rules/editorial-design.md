---
trigger: glob
globs: "*.css, *.html"
description: "Quiet-Scholar Editorial Design Tokens, @layer-Regeln, WCAG-AA-Kontrastpflicht und Anti-AI-Slop-Verbote."
---

# Quiet Scholar — Editorial Design System (`V2/`)

## 1. CSS Cascade Layers (kein `!important`)
- Deklariere in `V2/design-system.css` zuoberst: `@layer legacy, tokens, base, components, overrides;`
- Binde `V2/style.css` über `@import url('./style.css') layer(legacy);` ein. Alle neuen Designregeln liegen ausschließlich in `tokens`, `base`, `components` und `overrides` — ohne `!important`.

## 2. WCAG-2.2-AA Color Tokens (`>= 4.5:1`)
- **Light:** `--bg-canvas: #FAF9F6`, `--bg-surface: #FFFFFF`, `--bg-subtle: #F2F0EB`, `--text-primary: #18181B`, `--text-secondary: #52525B`, `--text-muted: #6B6B74`, `--border-hairline: #E4E2DC`, `--accent-primary: #1E4D7B`, `--accent-hover: #163A5E`, `--accent-soft: #EAF1F8`, `--on-accent: #FFFFFF`, `--status-success: #1F6F50`, `--status-warning: #9A5B13`, `--status-danger: #A63232`.
- **Dark:** `--bg-canvas: #121214`, `--bg-surface: #1B1B1E`, `--bg-subtle: #242429`, `--text-primary: #F4F3EF`, `--text-secondary: #B4B4BC`, `--text-muted: #8E8E98`, `--border-hairline: #2E2E35`, `--accent-primary: #6BA3D6`, `--accent-hover: #87B6E0`, `--accent-soft: #1C2938`, `--on-accent: #121214`, `--status-success: #58B98D`, `--status-warning: #E2A354`, `--status-danger: #E06C6C`.

## 3. Typografie, 4px-Grid & Form
- **Display & Vokabel-Kopfzeile:** `'Fraunces', 'Newsreader', Georgia, serif`
- **UI & Fließtext:** `'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'SF Pro Text', sans-serif`
- **IPA, Zahlen, Timer & Zähler (nur dort!):** `'IBM Plex Mono', ui-monospace, SFMono-Regular, monospace`
- **Größenskala (px):** `12, 14, 16, 20, 24, 32`
- **Abstandsskala (px):** `4, 8, 12, 16, 24, 32, 48`
- **Radien:** Controls/Pills `8px`, Cards `12px`, Sheets/Modals `16px`.
- **Elevation:** Keine farbigen Glow-Schatten; Trennung über `1px` Hairline-Border + Canvas/Surface-Tonwert; neutraler Schattenton nur für schwebende Popovers, Modals und die Bottom-Bar.

## 4. Anti-AI-Slop-Verbote
- Kein Sparkle-Icon (`✦`) als Logo → schlichtes Lesezeichen-SVG (`1.5px` Stroke).
- Keine Lila-/Indigo-/Rosa-Verläufe auf Karten, Buttons, Fortschrittsbalken oder Überschriften.
- Keine Regenbogen-Level-Buttons (A1–C1) → ruhige Segment-Chips (`--bg-subtle` inaktiv, `--accent-primary` aktiv).
- Keine UI-Emojis → einheitliche `16–18px` Line-SVGs (`stroke-width: 1.5`, `currentColor`).
- Maximal **1 gefüllter Primär-CTA** gleichzeitig im sichtbaren Viewport.
- Keine verschachtelten Box-in-Box-Rahmen, keine Desktop-Tastaturhinweise auf Touch-Geräten (`@media (hover: hover) and (pointer: fine)`).
- Bottom-Bar auf Mobilgeräten: exakt **5 feste, nicht scrollbare Tabs** (`Heute`, `Lernen`, `Reader`, `Podcast`, `Abitur`), Touch-Ziel `>= 44×44px`, keine 4-stelligen Badges.
