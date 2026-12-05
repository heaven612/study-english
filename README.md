# The Explorer's Dash

A 100% voice-controlled Neon Vector & 3D Temple Run speaking adventure built with React, TypeScript, Tailwind CSS, HTML5 Canvas, Three.js, Web Speech API, Web Audio API, and Gemini.

## Features

- **8 Unlocked Explorer Worlds (Units 1–8)** with distinct visual styles:
  - **3D Temple Run (Three.js WebGL)**: Unit 5 (*Extreme Weather*), Unit 6 (*Copycat Animals*), Unit 8 (*Life Out There*) — plus optional style override to play any unit in 3D.
  - **Aqua Sub Glider (2D)**: Unit 1 (*Wonders of the Sea*).
  - **Neon Geometry / Hoverboard Dash (2D)**: Unit 2 (*Good Idea!*), Unit 4 (*The Science of Fun*).
  - **Rhythm Beat Stage (2D)**: Unit 3 (*That's Really Interesting!*), Unit 7 (*Music in Our World*).
- **3-Phase Run per Unit**:
  1. **Pronunciation Sprint**: Real-time fuzzy phonetic matching with *PERFECT!* Super Dash, *GOOD!* jump, and Slow-Motion Pronunciation Coach with syllable splits + model audio.
  2. **Fluency & Rhythm Dash**: Speak full unit grammar chunks to trigger Nitro Boost and outrun each biome's pursuer.
  3. **Interactive NPC Boss Checkpoint**: Open-ended spoken dialogue evaluated by Gemini (`gemini-4-hydrogen`) via server proxy, with an automatic Offline Smart Mode fallback (≥ 75% phonetic/keyword match).
- **Audio-Reactive Visuals & Ducking**: Synthesized Web Audio music that automatically ducks when speaking or listening to TTS.
- **Skins, Badges, Analytics & QA Mode**: 5 unlockable Explorer suits, 8 badges saved in `localStorage`, Voice Analytics Summary, and a built-in Developer QA Mode in Settings for keyboard testing.

## Getting Started

1. **Install dependencies**
   ```bash
   npm install
   ```

2. **Configure environment variables**
   Copy `.env.example` to `.env` and add your Gemini API key (optional — Phase 3 automatically falls back to Offline Smart Mode if unset):
   ```bash
   cp .env.example .env
   ```

3. **Run in development**
   ```bash
   npm run dev
   ```
   Open [http://localhost:3000](http://localhost:3000) in Chrome or Edge (recommended for Web Speech API).

4. **Build for production**
   ```bash
   npm run build
   npm start
   ```
