/* Status layout documented by emerytech/openpuck OpenPuck/webusb_config.cpp.
   Frame offsets include the A5 marker and length; payload offsets do not. */
(function (root) {
  function parseStatus(payload) {
    const p = new Uint8Array(payload);
    if (p.length < 51 || p[0] < 1) throw new Error('Unsupported or truncated OpenPuck status.');
    const u16 = n => p[n] | p[n + 1] << 8;
    const slots = [];
    if (p[0] >= 8 && p.length >= 73) for (let i = 0; i < 4; i++) slots.push({ slot: i + 1, connected: p[61 + i * 3] === 1, battery: p[62 + i * 3] || null, rssi: p[63 + i * 3] ? -p[63 + i * 3] : null });
    return { protocol: p[0], mode: p[1], connected: p[11] === 1, reports: u16(12), newReports: u16(15), battery: p[36] || null, rssi: p[37] ? -p[37] : null, dirty: p[38] !== 0, build: new TextDecoder().decode(p.slice(39, 51)).replace(/\0.*$/, ''), slots };
  }
  function compareVersions(installed, latest, dirty = false) {
    const parse = value => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(value || '')?.slice(1).map(Number);
    const a = parse(installed), b = parse(latest);
    if (!a || !b || dirty) return 'unknown';
    for (let i = 0; i < 3; i++) { if (a[i] < b[i]) return 'older'; if (a[i] > b[i]) return 'newer'; }
    return 'current';
  }
  class Frames {
    constructor(onBonds) { this.buffer = new Uint8Array(); this.onBonds = onBonds; }
    push(bytes) {
      const merged = new Uint8Array(this.buffer.length + bytes.length); merged.set(this.buffer); merged.set(bytes, this.buffer.length);
      this.buffer = merged;
      const results = [];
      while (this.buffer.length >= 2) {
        if (![0xa5, 0xa7].includes(this.buffer[0])) { this.buffer = this.buffer.slice(1); continue; }
        const length = this.buffer[1];
        if (length < 51) { this.buffer = this.buffer.slice(1); continue; }
        if (this.buffer.length < length + 2) break;
        if (this.buffer[0] === 0xa7) this.onBonds?.(this.buffer.slice(2, length + 2));
        else results.push(parseStatus(this.buffer.slice(2, length + 2)));
        this.buffer = this.buffer.slice(length + 2);
      }
      return results;
    }
  }
  const api = { parseStatus, compareVersions, Frames };
  if (typeof module !== 'undefined') module.exports = api; else root.puckProtocol = api;
})(globalThis);
