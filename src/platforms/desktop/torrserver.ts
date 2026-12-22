import type { DesktopBridge } from './bridge';

/**
 * Built-in TorrServer: DISABLED (user tested it on Mac, it worked poorly — postponed).
 * Code is kept; flip to true and restore the build bits listed in CLAUDE.md to bring it back.
 */
export const LOCAL_TS_ENABLED = false;
export const canLocalTs = () => LOCAL_TS_ENABLED && !!window.lumo?.tsLocal;

export const localTs: DesktopBridge['tsLocal'] = (...args) => window.lumo!.tsLocal(...args);
