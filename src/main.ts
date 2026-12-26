/// <reference types="vite/client" />
import './styles.css';
import { LastNightBridgeGame } from './game';

const root = document.getElementById('game-root');
if (root) {
  const game = new LastNightBridgeGame(root);
  // Lets automated play checks read state; stripped from the published build.
  if (import.meta.env.DEV) (window as unknown as { lnb: unknown }).lnb = game;
}
