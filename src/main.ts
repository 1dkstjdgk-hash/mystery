import './styles.css';
import { LastNightBridgeGame } from './game';

const root = document.getElementById('game-root');
if (root) {
  new LastNightBridgeGame(root);
}
