// HID report 2 addresses one receiver slot. Report 1 addresses a controller,
// directly via USB or through the radio on that same receiver interface.
(function (root) {
  const P = typeof module === 'undefined' ? root.puckPairing : require('./pairing.js');
  const { command, serial, serialBytes, readController, writeSetting, keyName, equal, sameTable } = P;
  const receivers = [0x1304, 0x1305];
  const controllers = [0x1301, 0x1302, 0x1303, 0x1205];
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const failure = 'Devices or slots changed. Refresh and try again.';
  async function identify(dev, rid) {
    const id = await command(dev, 0xae, [1], true, rid);
    if (id[0] !== 1) throw new Error(failure);
    const value = serial(id.slice(1));
    serialBytes(value);
    return value;
  }
  async function readPuck(devs) {
    const slots = [];
    for (const dev of devs) {
      const record = Array.from(await command(dev, 0xa3, [], true, 2));
      const live = await command(dev, 0xb4, [], true, 2);
      if (record.length !== 24 || live.length !== 1) throw new Error('Incomplete receiver reply.');
      if (!record.slice(0, 8).some(Boolean) && record.some(Boolean))
        throw new Error('Unrecognized receiver record. Pairing stopped.');
      slots.push({
        slot: slots.length,
        used: record.slice(0, 8).some(Boolean),
        active: live[0] === 2,
        record,
      });
    }
    return slots;
  }
  // WebHID enumeration order can change after reconnect. Only a matching
  // OpenPuck export can establish which physical slot an interface controls.
  async function mapReceiver(device, slots) {
    const usb = device.transport;
    if (usb?.identity()?.serial !== device.serial) return;
    let exported;
    try {
      exported = P.bonds(await usb.getBonds());
    } catch {
      return; // Unavailable or older firmware. Keep occupied entries read-only.
    }
    if (usb.identity()?.serial !== device.serial) return;
    const used = exported.filter((r) => r.used);
    const occupied = slots.filter((r) => r.used);
    if (used.length !== occupied.length) throw new Error(failure);
    if (used.some((r) => !occupied.some((h) => equal(h.record, r.record)))) throw new Error(failure);
    const positions = occupied.map((r) => {
      const matches = used.filter((e) => equal(e.record, r.record));
      return matches.length === 1 ? matches[0].slot : undefined;
    });
    if (positions.includes(undefined) || new Set(positions).size !== occupied.length) return;
    occupied.forEach((r, i) => (r.physical = positions[i]));
  }
  async function readPad(dev) {
    const mode = await command(dev, 0xed, new TextEncoder().encode('user/wireless_transport\0'), true);
    if (mode.length !== 1) throw new Error('Cannot read the controller. Connect it via USB.');
    return (await readController(dev)).map((row) => ({ ...row, active: mode[0] === row.slot + 2 }));
  }
  async function read(device) {
    for (const dev of device.devs) {
      if (!dev.opened || (await identify(dev, device.puck ? 2 : 1)) !== device.serial)
        throw new Error(failure);
    }
    const slots = device.puck ? await readPuck(device.devs) : await readPad(device.devs[0]);
    if (device.puck) await mapReceiver(device, slots);
    if (device.via) {
      const [link] = await readPuck(device.devs);
      if (
        !link.active ||
        !link.used ||
        !slots.some((row) => row.used && equal(row.record.slice(0, 8), link.record.slice(0, 8)))
      ) {
        throw new Error('Wireless link changed. Connect the controller via USB and refresh.');
      }
    }
    return slots;
  }
  async function adopt(picked, metadata, puck, transport) {
    const valid = picked.filter(
      (d) =>
        d.vendorId === 0x28de &&
        (puck ? receivers : controllers).includes(d.productId) &&
        d.collections.some((c) => c.usagePage === 0xff00),
    );
    const full = valid.filter((d) => d.collections.some((c) => c.usagePage === 1));
    const candidates = puck && full.length ? full : valid;
    const devs = [];
    let id;
    for (const dev of candidates) {
      try {
        if (!dev.opened) await dev.open();
        const current = await identify(dev, puck ? 2 : 1);
        if (metadata?.serial && metadata.serial !== current) throw new Error(failure);
        if (puck) await readPuck([dev]);
        else await readPad(dev);
        if (id && id !== current) throw new Error(failure);
        id = current;
        devs.push(dev);
        if (!puck) break;
      } catch {
        await dev.close().catch(() => {});
      }
    }
    if (devs.length !== (puck ? 4 : 1)) {
      for (const dev of devs) await dev.close().catch(() => {});
      throw new Error(
        puck
          ? 'Could not verify four receiver slots. Use Steam mode, close Steam and check HID permissions.'
          : 'Could not read the USB controller. Check its power and cable, then close Steam.',
      );
    }
    return { devs, serial: id, puck, transport };
  }
  function paired(device, controller) {
    return (
      device.serial === controller.via ||
      device.slots.some(
        (p) =>
          p.used && controller.slots.some((c) => c.used && equal(p.record.slice(0, 8), c.record.slice(0, 8))),
      )
    );
  }
  function changes(action, device, i, value, controller, j) {
    const row = device.slots[i];
    if (!row) throw new Error(failure);
    if (action === 'restore') {
      if (device.puck || device.recovery?.target !== i) throw new Error(failure);
      return [[device, i, device.recovery.record]];
    }
    if (device.recovery) throw new Error('Restore the interrupted swap before editing these slots.');
    if (action === 'pair') {
      if (!device.puck || !controller || controller.puck || row.used || controller.slots[j]?.used !== false)
        throw new Error('Choose two empty slots.');
      if (paired(device, controller)) throw new Error('Already paired. Move the controller pairing instead.');
      const key = Array.from(crypto.getRandomValues(new Uint8Array(8)));
      if (!key.some(Boolean)) throw new Error('Unable to create a pairing.');
      return [
        [device, i, [...key, ...serialBytes(controller.serial)]],
        [controller, j, [...key, ...serialBytes(device.serial)]],
      ];
    }
    if (!row.used) throw new Error('This slot is empty.');
    if (device.puck && row.physical === undefined)
      throw new Error('Connect this OpenPuck in Inspect & test and refresh to verify its slots.');
    if (action === 'rename') {
      if (!/^[ -~]{1,15}$/.test(value) || value.trim() !== value)
        throw new Error('Enter 1–15 printable ASCII characters, without spaces at either end.');
      return [
        [
          device,
          i,
          [...row.record.slice(0, 8), ...Array.from(value.padEnd(16, '\0'), (s) => s.charCodeAt(0))],
        ],
      ];
    }
    if (action === 'forget') return [[device, i, Array(24).fill(0)]];
    if (action === 'swap' && !device.puck)
      return [
        [device, 1 - i, row.record],
        [device, i, device.slots[1 - i].record],
      ];
    throw new Error('Unknown pairing action.');
  }
  function request(action, device, slots, target) {
    return {action, serial: device.serial, records: slots.map((r) => r.record), target};
  }
  async function recovery(device, slots, store) {
    if (device.puck || !slots.every((r) => r.used) || !equal(slots[0].record, slots[1].record)) return null;
    return store(request('read', device, slots));
  }
  async function apply(steps, backup, store) {
    const expected = new Map();
    for (const [device] of steps) {
      if (expected.has(device)) continue;
      const fresh = await read(device);
      if (!sameTable(fresh, device.slots) || fresh.some((r, i) => r.active !== device.slots[i].active))
        throw new Error(failure);
      if (device.puck && fresh.some((r, i) => r.physical !== device.slots[i].physical))
        throw new Error(failure);
      const current = await recovery(device, fresh, store);
      if ((device.recovery || current) && (!device.recovery || !current ||
          current.target !== device.recovery.target || !equal(current.record, device.recovery.record)))
        throw new Error(failure);
      expected.set(device, fresh);
    }
    const [[first, target]] = steps;
    const swapping = !first.puck && steps.length === 2 && first.slots.every((r) => r.used);
    const recovering = !!first.recovery;
    if (swapping && equal(first.slots[0].record.slice(0, 8), first.slots[1].record.slice(0, 8)))
      throw new Error('The slots already contain the same pairing.');
    await backup(Array.from(expected, ([d, slots]) => ({ serial: d.serial, receiver: d.puck, slots })));
    if (swapping) await store(request('save', first, first.slots, target));
    try {
      for (const [device, i, value] of steps) {
        const rows = expected.get(device);
        rows[i] = { ...rows[i], record: value, used: value.slice(0, 8).some(Boolean) };
        const dev = device.devs[device.puck ? i : 0];
        if (device.puck) {
          await command(dev, 0xa2, value, false, 2);
          await sleep(85);
        } else {
          await writeSetting(dev, keyName(i), value);
        }
        const after = device.puck ? await readPuck(device.devs) : await readController(dev);
        if (!sameTable(rows, after)) throw new Error('Pairing readback failed.');
      }
    } catch {
      if (swapping || recovering)
        throw new Error('Swap incomplete. Reconnect the controller by USB and refresh. Choose Restore interrupted swap if offered.');
      throw new Error(
        'Change incomplete. A private backup was saved. Reconnect by USB and refresh before retrying.',
      );
    }
    if (swapping || recovering) await store({ action: 'clear', serial: first.serial });
  }
  function attach({ cleanup, setBusy, blocked, transport }) {
    const el = (id) => document.getElementById(id);
    const status = (msg) => {
      el('advanced-status').textContent = msg;
    };
    const devices = new Map();
    const node = (tag, text, css) => {
      const n = document.createElement(tag);
      if (text) n.textContent = text;
      if (css) n.className = css;
      return n;
    };
    const button = (text, fn, css = 'text-button') => {
      const b = node('button', text, css);
      b.onclick = fn;
      return b;
    };
    const title = (d) =>
      (d.puck ? 'Receiver ' : d.via ? 'Wireless controller ' : 'USB controller ') + d.serial;
    const position = (d, r) =>
      d.puck && r.physical === undefined ? 'entry ' + (r.slot + 1) : 'slot ' + ((r.physical ?? r.slot) + 1);
    let visible = [],
      running = false;
    async function operation(fn) {
      if (running || blocked()) {
        status('Finish the current device operation first.');
        return;
      }
      running = true;
      setBusy(true);
      let locked = false;
      el('advanced')
        .querySelectorAll('input,button,select')
        .forEach((n) => (n.disabled = true));
      try {
        await window.flasher.pairLock(true);
        locked = true;
        await cleanup();
        status('Reading devices…');
        await fn();
      } catch (e) {
        visible = [];
        status(e.message);
      } finally {
        if (locked) await window.flasher.pairLock(false).catch(() => {});
        running = false;
        setBusy(false);
        el('advanced')
          .querySelectorAll('button')
          .forEach((n) => (n.disabled = false));
        if (!el('advanced').open) release();
        render();
      }
    }
    async function refresh(result = '') {
      visible = [];
      const errors = [];
      for (const [id, d] of devices) {
        try {
          d.slots = await read(d);
          d.recovery = await recovery(d, d.slots, window.flasher.pendingSwap);
          visible.push(d);
        } catch (e) {
          devices.delete(id);
          for (const dev of d.devs) await dev.close().catch(() => {});
          errors.push(title(d) + ' unavailable. Add it again.');
          continue;
        }
        if (!d.puck) continue;
        for (const r of d.slots.filter((x) => x.active && x.used)) {
          try {
            const dev = d.devs[r.slot];
            const pad = {
              puck: false,
              devs: [dev],
              serial: await identify(dev, 1),
              via: d.serial,
              link: position(d, r),
            };
            pad.slots = await read(pad);
            pad.recovery = await recovery(pad, pad.slots, window.flasher.pendingSwap);
            if (!devices.has(pad.serial)) visible.push(pad);
          } catch {
            errors.push(
              title(d) + ' ' + position(d, r) +
                ' did not answer wirelessly. Connect the controller by USB or update the receiver.',
            );
          }
        }
      }
      status(
        [result, ...errors].filter(Boolean).join(' ') ||
          (visible.length
            ? 'Expand a device to manage its slots.'
            : 'Add a receiver or controller to get started.'),
      );
    }
    async function add(puck) {
      const picked = await navigator.hid.requestDevice({
        filters: (puck ? receivers : controllers).map((productId) => ({
          vendorId: 0x28de,
          productId,
          usagePage: 0xff00,
        })),
      });
      if (!picked.length) throw new Error('No device selected. Check USB access and try again.');
      const device = await adopt(picked, await window.flasher.hidSelection(), puck, transport);
      const old = devices.get(device.serial);
      if (old) for (const d of old.devs) if (!device.devs.includes(d)) await d.close().catch(() => {});
      devices.set(device.serial, device);
      await refresh();
    }
    function edit(action, d, i, value = '', ctrl, j) {
      if (running || blocked()) return;
      const row = d.slots[i];
      const name = row.used ? serial(row.record.slice(8)) : '';
      const side = title(d) + ' · ' + position(d, row) + (name ? ' “' + name + '”' : '');
      const message =
        action === 'restore'
          ? 'Restore ' + title(d) + ' slot ' + (i + 1) + ' from the interrupted swap? The other slot stays unchanged.'
          : action === 'forget'
          ? 'Forget ' + side + '? Only this side will be cleared.'
          : action === 'swap'
            ? 'Swap slots 1 and 2 on ' + title(d) + '? Power cycle to apply.'
            : action === 'pair'
              ? 'Pair ' + side + ' with ' + title(ctrl) + ' · slot ' + (j + 1) + '?'
              : action === 'reboot'
                ? 'Restart ' + title(d) + '? The connection will briefly drop.'
                : 'Rename ' + side + ' to “' + value + '”?';
      if (!window.confirm(message)) return;
      operation(async () => {
        if (action === 'reboot') {
          if (!sameTable(await read(d), d.slots)) throw new Error(failure);
          await command(d.devs[0], 0x95, d.via ? [0x52, 0xaf, 0x27, 0xa4] : []);
          visible = [];
          status('Restart requested. Refresh after the controller reconnects.');
          return;
        }
        const steps = changes(action, d, i, value, ctrl, j);
        await apply(steps, (data) => window.flasher.backupPairing(data), window.flasher.pendingSwap);
        await refresh(
          action === 'restore'
            ? 'Original controller slots restored and verified.'
            : action === 'swap'
            ? 'Slots verified. Power cycle to use the new order.'
            : action === 'pair'
              ? 'Both slots verified. Power on with Steam + A + ' + (j ? 'L1' : 'R1') + '.'
              : action === 'forget'
                ? 'Slot cleared and verified on this device only.'
                : 'Name verified and saved.',
        );
      });
    }
    function slotSummary(d) {
      const info = [];
      if (d.via) info.push('Via ' + d.via + ' ' + d.link);
      const active = d.slots.filter((r) => r.active).map((r) => position(d, r));
      if (active.length) info.push((d.puck ? 'Live ' : 'Selected ') + active.join(', '));
      info.push(d.slots.filter((r) => !r.used).length + ' free');
      return info.join(' · ');
    }
    function render() {
      const box = el('pair-devices'),
        choices = el('pair-select');
      const expanded = new Set(Array.from(box.querySelectorAll('.bond-card[open]'), (n) => n.dataset.device));
      box.replaceChildren();
      choices.replaceChildren();
      const freeP = [],
        freeC = [];
      for (const d of visible) {
        const card = node('details', null, 'bond-card');
        card.dataset.device = (d.puck ? 'receiver:' : 'controller:') + d.serial;
        card.open = expanded.has(card.dataset.device);
        const summary = node('summary');
        summary.append(node('strong', title(d)), node('small', slotSummary(d)));
        card.append(summary);
        if (d.puck && d.slots.some((r) => r.used && r.physical === undefined)) {
          card.append(node('p', 'Receiver entries are read-only until verified. Connect this OpenPuck above and refresh. Valve receivers do not provide slot verification.', 'fine'));
        }
        for (const r of d.slots) {
          const i = r.slot,
            row = node('div', null, 'bond-row');
          const label = serial(r.record.slice(8));
          const location = position(d, r);
          row.append(node('span', location[0].toUpperCase() + location.slice(1) +
            (r.active ? (d.puck ? ' · live' : ' · selected') : '')));
          if (!r.used) {
            row.append(node('span', 'Empty', 'mint'));
            (d.puck ? freeP : freeC).push([d, i]);
          } else if (d.recovery || (d.puck && r.physical === undefined)) {
            row.append(node('span', label || 'Unnamed'));
          } else {
            const input = node('input');
            input.value = label;
            input.maxLength = 15;
            input.placeholder = 'Unnamed';
            input.setAttribute('aria-label', title(d) + ' ' + location + ' name');
            row.append(
              input,
              button('Rename', () => edit('rename', d, i, input.value)),
              button('Forget', () => edit('forget', d, i), 'text-button forget'),
            );
          }
          card.append(row);
        }
        if (!d.puck) {
          const used = d.slots.find((r) => r.used);
          if (d.recovery) {
            card.append(node('p', 'The previous swap stopped after one write. Restore the original pairing before editing these slots.', 'fine'));
            card.append(button('Restore interrupted swap', () => edit('restore', d, d.recovery.target)));
          } else if (used)
            card.append(
              button(d.slots.every((r) => r.used) ? 'Swap slots' : 'Move to empty slot', () =>
                edit('swap', d, used.slot),
              ),
            );
          card.append(button('Restart controller', () => edit('reboot', d, 0)));
        }
        box.append(card);
      }
      const padsFor = (rx) => freeC.filter(([pad]) => !paired(rx, pad));
      const receivers = freeP.filter(([rx]) => padsFor(rx).length);
      if (receivers.length) {
        const fill = (select, rows) => {
          select.replaceChildren();
          rows.forEach(([d, i], n) => select.add(new Option(title(d) + ' · ' + position(d, d.slots[i]), String(n))));
        };
        const p = node('select'),
          c = node('select');
        p.setAttribute('aria-label', 'Receiver slot');
        c.setAttribute('aria-label', 'Controller slot');
        fill(p, receivers);
        p.onchange = () => fill(c, padsFor(receivers[+p.value][0]));
        p.onchange();
        choices.append(
          node('h3', 'Pair using empty slots'),
          p,
          c,
          button(
            'Pair selected slots',
            () => {
              const [d, i] = receivers[+p.value],
                [ctrl, j] = padsFor(d)[+c.value];
              edit('pair', d, i, '', ctrl, j);
            },
            'secondary',
          ),
        );
      }
    }
    el('add-receiver').onclick = () => operation(() => add(true));
    el('add-controller').onclick = () => operation(() => add(false));
    el('refresh-pairings').onclick = () => operation(() => refresh());
    navigator.hid?.addEventListener?.('disconnect', () => {
      if (!running) {
        visible = [];
        render();
        status('Device disconnected. Refresh to continue.');
      }
    });
    function release() {
      for (const d of devices.values()) for (const dev of d.devs) dev.close().catch(() => {});
      devices.clear();
      visible = [];
      render();
      status('');
    }
    el('advanced').addEventListener('toggle', () => {
      if (!el('advanced').open && !running) release();
    });
  }
  const api = { attach, changes, apply, read, adopt, recovery };
  if (typeof module !== 'undefined') module.exports = api;
  else root.advancedPairing = api;
})(globalThis);
