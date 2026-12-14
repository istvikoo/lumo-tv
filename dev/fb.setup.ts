// Browser stand-ins for dev/fb.test.ts (runs in Node against the Firebase emulator). Imported first.
class Mem {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  get length() { return this.m.size; }
  clear() { this.m.clear(); }
}
export const devices = { a: new Mem(), b: new Mem() };
const g = globalThis as any;
g.window = g;
g.dispatchEvent = () => true;
g.localStorage = devices.a;
const doc = new EventTarget() as any;
doc.hidden = false;
g.document = doc;
/** Switch the "device" whose localStorage the code sees. */
export function use(d: keyof typeof devices) {
  g.localStorage = devices[d];
}
