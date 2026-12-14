// node dev/watch.mjs <iina|vlc|mpv> <url> [start, s] — play a link in a player of this computer and see what it tells
// (the same code as in Lumo: desktop/players.cjs)
import { createRequire } from 'node:module';
const { PLAYERS } = createRequire(import.meta.url)('../desktop/players.cjs');
const [, , id, url, start] = process.argv;
let n = 0;
const { done } = await PLAYERS[id].open(url, 'Lumo test', start === undefined ? undefined : start * 1000, (p) => {
  if (n++ % 3 === 0) console.log(p);
});
console.log('answer', done ? await done : 'none (this player does not tell)');
process.exit();
