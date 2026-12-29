// What Lumo uses and the WebView of an older Android lacks, down to Chrome 66 (index.html asks to update anything
// older). A newer function that is not here leaves a blank screen on such a TV: npm run test:webview
const add = (owner: object, name: string, value: unknown) => {
  if (!(name in owner)) Object.defineProperty(owner, name, { value, writable: true, configurable: true });
};

// Chrome 86
add(Element.prototype, 'replaceChildren', function (this: Element, ...nodes: (Node | string)[]) {
  this.textContent = '';
  this.append(...nodes);
});
// Chrome 73
add(Object, 'fromEntries', (entries: Iterable<[string, unknown]>) => {
  const out: Record<string, unknown> = {};
  for (const [key, value] of entries) out[key] = value;
  return out;
});
// Chrome 69
add(Array.prototype, 'flat', function (this: unknown[], depth = 1) {
  return this.reduce<unknown[]>((out, x) => out.concat(Array.isArray(x) && depth > 1 ? x.flat(depth - 1) : x), []);
});
add(Array.prototype, 'flatMap', function (this: unknown[], f: (x: unknown, i: number, all: unknown[]) => unknown, self?: unknown) {
  return this.map(f, self).flat();
});
