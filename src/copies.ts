// Copies recorded in a cinema, by the words in a release title. Pure, no imports.

const word = (re: string) => new RegExp(`(?:^|[^a-z0-9а-яёіїєґ])(?:${re})(?![a-z0-9а-яёіїєґ])`, 'i');
const KINDS: ['CAM' | 'TS' | 'TC', RegExp][] = [
  ['CAM', word('(?:hd|hq)?-?cam(?:-?rip)?|экранка|екранка')],
  ['TS', word('(?:hd|hq)?-?ts(?:-?rip)?|tele-?synch?')],
  ['TC', word('(?:hd|hq)?-?tc(?:-?rip)?|tele-?cine')],
];

/** The worst kind mentioned ("TC video, TS sound" is TS); '' = an ordinary release. */
export function cinemaCopy(text: string): 'CAM' | 'TS' | 'TC' | '' {
  const found = KINDS.find(([, re]) => re.test(text));
  return found ? found[0] : '';
}

/** What follows the year: the film itself may be called "Cam". */
export function afterYear(title: string, year: string): string {
  const i = year ? title.lastIndexOf(year) : -1;
  return i < 0 ? title : title.slice(i + year.length);
}
