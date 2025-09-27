Pet Companion Game
1. Overview

A simple virtual pet (bird) that reacts to user text input.

Core vibe: quiet, wise, companion.

Goal: emotional engagement through animations, secret feedback, and collectible rewards.

Constraints: minimal animations (use existing riv assets), rely on state changes, and simple assets (PNG, gradients, text boards).

2. Core Loop

User types feeling / journal entry/ free chat

System sentiment analysis (LLM).

Pet reaction:

Animation state (happy, sad, neutral).

Possible gift drop.

Rare: secret wisdom board.

3. Features
A. Pet States

Happy, Sad, neutral (existing Rive animations).


B. Feedback Layers

Layer 1: Animation (always shown).


Layer 2: Secret wisdom board 

Triggered when user types many words about 1 same thing (> 3 times input words about similar things).


Layer 3: Gift system (rare)

Pet drops PNG item (feather, gem, seed, star).

Items stored in “collection chest.”


Static board PNG appears with short poetic text (“Rest.” “Shine.” “Grow.”).



3. Triggers & Logic

Sentiment Analysis (LLM):

Positive → Happy animation 

Negative → Sad animation 

Neutral → Bored/calm animation 


Secret Wisdom Board:

10–20% chance when user input length > 100 chars or > 3 times input words about similar things

Show short phrase or symbolic icon (drawing a meaning thing by LLM)

4. Monetization (Future Scope)

Wisdom board expansion packs.

5. Technical Notes

Frontend: Use Rive for animations + overlays.

Backend:

LLM for sentiment classification.

Simple rules engine for triggers.

Assets: Reuse existing pet states + static PNGs (gifts, board, backgrounds).