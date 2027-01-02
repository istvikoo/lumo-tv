import { settings } from './store';
import { lowPower } from './homeconfig';
import { deviceRam } from './platforms/device';

const RAM = 'device-ram';

export const economy = () => lowPower(settings().performanceMode,
  Number(localStorage.getItem(RAM)) || (navigator as Navigator & { deviceMemory?: number }).deviceMemory, navigator.hardwareConcurrency);

export function applyPerformance() {
  document.documentElement.classList.toggle('economy', economy());
}

/** The browser rounds the memory (1.5 GB may become 2): Android's own figure is kept for the next starts. */
export async function measureRam() {
  try {
    const gb = await deviceRam();
    if (gb) localStorage.setItem(RAM, String(gb));
    applyPerformance();
  } catch { /* the browser's figure is used */ }
}
