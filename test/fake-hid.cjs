// A browser-compatible WebHID fixture, shared by Electron and the protocol tests.
module.exports = function fakeHid() {
  const encoder = new TextEncoder(),
    decoder = new TextDecoder();
  const bond = (id, label) => [...Array(8).fill(id), ...encoder.encode(label.padEnd(16, '\0'))];
  const empty = () => Array(24).fill(0);
  const receiver = [empty(), empty(), bond(7, 'Den'), empty()];
  const wireless = [bond(7, 'Couchside'), empty()];
  const usb = [bond(5, 'Valve'), empty()];
  const writes = [];
  const make = (slot) => ({
    vendorId: 0x28de,
    productId: slot === null ? 0x1302 : 0x1304,
    collections: [{ usagePage: 0xff00 }, { usagePage: 1 }],
    opened: false,
    async open() {
      this.opened = true;
    },
    async close() {
      this.opened = false;
    },
    async sendFeatureReport(rid, bytes) {
      if (!this.opened) throw new Error('closed');
      const op = bytes[0],
        data = Array.from(bytes.slice(2, 2 + bytes[1]));
      const serial = rid === 2 ? 'PUCK' : slot === null ? 'WIRED' : 'AIRPAD';
      const key = decoder.decode(new Uint8Array(data.slice(0, data.indexOf(0))));
      const rows = slot === null ? usb : wireless;
      const index = key === 'esb/bond_2' ? 1 : 0;
      let out = [];
      switch (op) {
        case 0xae:
          out = [1, ...encoder.encode(serial)];
          break;
        case 0xb4:
          out = [slot === 2 ? 2 : 1];
          break;
        case 0xa3:
          out = receiver[slot];
          break;
        case 0xed:
          out = key === 'user/wireless_transport' ? [2] : rows[index];
          break;
        case 0xa2:
          writes.push([rid, op, slot]);
          if (!this.fail) receiver[slot] = data;
          break;
        case 0xee:
          this.staged = data.slice(data.indexOf(0) + 1);
          writes.push([rid, op, slot]);
          break;
        case 0xef:
          if (!this.fail) rows[index] = this.staged;
          writes.push([rid, op, slot]);
          break;
        case 0x95:
          writes.push([rid, op, slot]);
          break;
        default:
          throw new Error('unsupported command');
      }
      this.response = new DataView(new Uint8Array([rid, op, out.length, ...out]).buffer);
    },
    async receiveFeatureReport() {
      return this.response;
    },
  });
  const puck = receiver.map((_, i) => make(i)),
    pad = make(null);
  return { receiver, wireless, usb, writes, puck, pad, empty, bond };
};
