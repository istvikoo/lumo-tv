import { settings } from './store';
import { lowPower } from './homeconfig';

export const economy = () => lowPower(settings().performanceMode,
  (navigator as Navigator & { deviceMemory?: number }).deviceMemory, navigator.hardwareConcurrency);

export function applyPerformance() {
  document.documentElement.classList.toggle('economy', economy());
}
