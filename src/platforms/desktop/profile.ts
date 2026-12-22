import { isWindows } from '..';
import * as windows from './windows';
import * as macos from './macos';

// Keep the historical macOS fallback for older preloads without an OS field.
export const desktopProfile = isWindows ? windows : macos;
