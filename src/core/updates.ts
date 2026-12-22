export interface Release {
  version: string;
  notes: string;
  /** asset for this platform; '' = the release has none */
  url: string;
  at: number;
}

/** -1 / 0 / 1 for "0.19.2" vs "0.20.0" */
export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

export interface GitHubRelease {
  tag_name: string;
  draft: boolean;
  prerelease: boolean;
  body: string | null;
  assets: { name: string; state: string; browser_download_url: string }[];
}

/** Compare versions independently of GitHub's Latest badge and publication order. */
export function newestBuild(releases: GitHubRelease[], filename: string): Omit<Release, 'at'> | null {
  let best: Omit<Release, 'at'> | null = null;
  for (const r of releases) {
    if (r.draft || r.prerelease || !/^v?\d+\.\d+\.\d+$/.test(r.tag_name)) continue;
    const version = r.tag_name.replace(/^v/, '');
    if (best && compareVersions(version, best.version) <= 0) continue;
    const asset = r.assets.find(a => a.name === filename && a.state === 'uploaded');
    if (asset?.browser_download_url)
      best = { version, notes: (r.body || '').trim(), url: asset.browser_download_url };
  }
  return best;
}
