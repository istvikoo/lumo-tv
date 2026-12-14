// Run: npm run test:tint
import { pickColor } from '../src/tint';

let bad = 0;
const ok = (name: string, yes: boolean, got: unknown) => {
  if (!yes) bad++;
  console.log(yes ? 'ok ' : 'BAD', name, yes ? '' : JSON.stringify(got));
};
/** pixels: [how many, r, g, b] */
const px = (...parts: number[][]) => parts.flatMap(([n, r, g, b]) => Array.from({ length: n }, () => [r, g, b, 255]).flat());

const red = pickColor(px([200, 10, 10, 12], [60, 200, 30, 30], [124, 120, 118, 115]));
ok('red on a dark poster', !!red && (red[0] < 15 || red[0] > 345), red);
const blue = pickColor(px([300, 20, 60, 200], [84, 220, 180, 60]));
ok('the larger one wins', !!blue && blue[0] > 210 && blue[0] < 240, blue);
ok('dark and not too vivid', !!blue && blue[1] <= 60 && blue[2] <= 25, blue);
ok('black and white → none', pickColor(px([200, 0, 0, 0], [184, 250, 250, 250])) === null, 0);
ok('a small logo is not the color', pickColor(px([380, 30, 30, 30], [4, 255, 0, 0])) === null, 0);
ok('nothing → none', pickColor([]) === null, 0);

console.log(bad ? `${bad} failed` : 'all passed');
process.exit(bad ? 1 : 0);
