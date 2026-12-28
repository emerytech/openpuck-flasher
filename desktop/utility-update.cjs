const semver = require('semver');

const repo = 'emerytech/openpuck-flasher';
const endpoint = 'https://api.github.com/repos/' + repo + '/releases?per_page=30';
const assets = {
  'darwin-arm64': 'macOS-Apple-Silicon.dmg',
  'darwin-x64': 'macOS-Intel.dmg',
  'linux-x64': 'Linux-x64.AppImage',
  'win32-x64': 'Windows-x64.exe',
};

// GitHub’s /latest excludes previews. Only offer a published version that
// actually has a download and checksum list for this running binary.
function selectRelease(releases, installed, platform, arch) {
  const asset = assets[platform + '-' + arch];
  if (!Array.isArray(releases) || !semver.valid(installed) || !asset) throw Error('Unavailable');
  const preview = semver.prerelease(installed);
  let best;
  for (const r of releases) {
    const tag = r?.tag_name;
    if (r?.draft !== false || !r.published_at || typeof tag !== 'string' ||
        !/^v[0-9.]+(?:-beta\.[0-9]+)?$/.test(tag)) continue;
    const version = semver.valid(tag);
    if (!version || tag !== 'v' + version || !!semver.prerelease(version) !== r.prerelease ||
        (r.prerelease && !preview) || !semver.gt(version, best || installed)) continue;
    const names = ['Couchside-OpenPuck-' + asset, 'SHA256SUMS.txt'];
    if (Array.isArray(r.assets) && names.every(name =>
      r.assets.some(a => a?.name === name && a.state === 'uploaded' && a.size > 0))) best = version;
  }
  return best;
}

async function check(installed, platform = process.platform, arch = process.arch) {
  const response = await fetch(endpoint, {
    signal: AbortSignal.timeout(8000), redirect: 'error',
    headers: { 'User-Agent': 'Couchside-OpenPuck-Flasher', Accept: 'application/vnd.github+json' },
  });
  if (!response.ok) throw Error('Release lookup failed');
  const parts = [];
  let size = 0;
  for await (const part of response.body) {
    size += part.length;
    if (size > 2000000) throw Error('Release list too large');
    parts.push(part);
  }
  return selectRelease(JSON.parse(Buffer.concat(parts)), installed, platform, arch);
}

// Never pass through a URL from a release, the renderer or a local file.
function releasePage(version) {
  if (!version || semver.valid(version) !== version) throw Error('No utility update selected.');
  return 'https://github.com/' + repo + '/releases/tag/v' + version;
}

module.exports = { check, selectRelease, releasePage };
