/// <reference types="vite/client" />
import './styles.css';
import { LastNightBridgeGame } from './game';
import { GameStateManager } from './state';
import { initialLayer } from './progress';
import type { ChapterId } from './types';

// Local try-out shortcut: `?chapter=2` starts a fresh save there. Stripped from the published build.
if (import.meta.env.DEV) {
  const wanted = Number(new URLSearchParams(location.search).get('chapter'));
  if (Number.isInteger(wanted) && wanted >= 1 && wanted <= 5) {
    const chapter = wanted as ChapterId;
    const state = new GameStateManager();
    state.data = { ...state.createFresh(), chapter, maxChapterUnlocked: chapter, layer: initialLayer(chapter) };
    state.save();
    // A reload should resume, not wipe the progress made since.
    history.replaceState(null, '', location.pathname);
  }
}

const root = document.getElementById('game-root');
if (root) {
  const game = new LastNightBridgeGame(root);
  // Lets automated play checks read state; stripped from the published build.
  if (import.meta.env.DEV) (window as unknown as { lnb: unknown }).lnb = game;
}
