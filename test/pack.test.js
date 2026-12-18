const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const zlib = require('node:zlib');
const path = require('node:path');
const { stage, zip, stripProbe, crc32 } = require('../tools/pack.js');

const root = path.join(__dirname, '..');
const files = stage(root);
const text = (n) => files.get(n).toString('utf8');

test('the store build has no probe: no file, no markup, no leftover reference', () => {
  assert.ok(!files.has('popup/probe.js'));
  for (const n of ['popup/popup.html', 'popup/popup.js']) assert.ok(!/probe/i.test(text(n)), n + ' still mentions the probe');
  for (const [n, d] of files) if (/\.(js|html)$/.test(n)) assert.ok(!/runProbe/.test(d.toString('utf8')), n + ' calls runProbe');
});

test('the popup still works without it: every script it loads is in the zip and parses', () => {
  const html = text('popup/popup.html');
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => path.posix.normalize('popup/' + m[1]));
  assert.ok(srcs.includes('popup/popup.js') && srcs.length >= 4);
  for (const s of srcs) {
    assert.ok(files.has(s), s + ' is missing from the zip');
    assert.doesNotThrow(() => new vm.Script(text(s), { filename: s }), s + ' does not parse');
  }
  // nothing at the top of popup.js may touch an element that was cut
  assert.ok(!/\$\('probe/.test(text('popup/popup.js')));
});

test('everything the manifest points at is in the zip; no tests, tools or dist inside', () => {
  const m = JSON.parse(text('manifest.json'));
  const need = [m.background.service_worker, m.action.default_popup, m.options_ui.page, ...Object.values(m.icons),
    ...m.content_scripts.flatMap((c) => c.js)];
  for (const n of need) assert.ok(files.has(n), n + ' missing');
  for (const n of files.keys()) assert.ok(!/^(test|tools|dist|\.github)\//.test(n), n + ' should not ship');
  assert.ok(files.has('offscreen/offscreen.html'));
});

test('stripProbe cuts marked blocks only, in html, css and js style', () => {
  const s = 'a\n<!-- probe:start -->\nX\n<!-- probe:end -->\nb\n  /* probe:start */\nY\n  /* probe:end */\nc\n// probe:start\nZ\n// probe:end\nd\n';
  assert.strictEqual(stripProbe(s), 'a\nb\nc\nd\n');
});

test('the zip is a valid archive: entries inflate back to the staged bytes', () => {
  const buf = zip(files);
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.strictEqual(buf.readUInt16LE(end + 10), files.size);
  let p = buf.readUInt32LE(end + 16);
  const seen = new Map();
  while (buf.readUInt32LE(p) === 0x02014b50) {
    const crc = buf.readUInt32LE(p + 16), csz = buf.readUInt32LE(p + 20), usz = buf.readUInt32LE(p + 24);
    const nl = buf.readUInt16LE(p + 28), off = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nl);
    const lnl = buf.readUInt16LE(off + 26);
    const data = zlib.inflateRawSync(buf.subarray(off + 30 + lnl, off + 30 + lnl + csz));
    assert.strictEqual(data.length, usz); assert.strictEqual(crc32(data), crc);
    assert.ok(data.equals(files.get(name)), name);
    seen.set(name, true);
    p += 46 + nl;
  }
  assert.strictEqual(seen.size, files.size);
});

test('the store build has the console logs off; the source has them on', () => {
  const fs = require('node:fs');
  const files = stage(path.join(__dirname, '..'));
  assert.match(files.get('src/debug.js').toString('utf8'), /self\.UKAI_DEBUG = false;/);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'src', 'debug.js'), 'utf8'), /self\.UKAI_DEBUG = true;/);
});

// ---- U-3: the switch stays out of the page's reach, and the store zip cannot ship with it on ----
const fs = require('node:fs');
const os = require('node:os');
const mainWorld = (m) => [...new Set(m.content_scripts.filter((c) => c.world === 'MAIN').flatMap((c) => c.js))];

test('the MAIN-world scripts do not load src/debug.js: a page could read or set window.UKAI_DEBUG', () => {
  const m = JSON.parse(text('manifest.json'));
  assert.ok(mainWorld(m).length >= 5);
  assert.ok(!mainWorld(m).includes('src/debug.js'));
});

test('the zip\'s MAIN-world files have debug off, each with a switch of its own inside its closure', () => {
  const m = JSON.parse(text('manifest.json'));
  for (const f of mainWorld(m)) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    const shipped = text(f);
    assert.ok(!/UKAI_DEBUG/.test(src), f + ' reads the page-visible UKAI_DEBUG');
    if (!/console\./.test(src)) continue; // logs nothing: needs no switch
    assert.match(src, /^[ \t]+const DEBUG = true;/m, f + ' has no switch of its own (inside its closure)');
    assert.match(shipped, /^[ \t]+const DEBUG = false;/m, f + ' ships with debug on');
    assert.ok(!/const DEBUG = true;/.test(shipped), f + ' ships with debug on');
  }
});

test('every console line that ships is behind the switch', () => {
  for (const [n, d] of files) {
    if (!/\.js$/.test(n)) continue;
    for (const line of d.toString('utf8').split('\n')) {
      if (/console\.\w+\(/.test(line)) assert.match(line, /DEBUG &&/, n + ': ' + line.trim());
    }
  }
});

function rootWith(rel, body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ukai-pack-'));
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), body);
  return dir;
}

test('a debug.js without the switch line: the pack throws (and so writes no zip)', () => {
  const dir = rootWith('src/debug.js', 'self.UKAI_DEBUG = 1;\n');
  assert.throws(() => stage(dir), { message: 'pack: the debug switch line was not found in src/debug.js' });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a MAIN-world file without its switch line: the pack throws', () => {
  const dir = rootWith('src/bridge.js', '(() => {\n  console.log(1);\n})();\n');
  assert.throws(() => stage(dir), { message: 'pack: the debug switch line was not found in src/bridge.js' });
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---- the manifest's key (UKAI-PAIR-1): it fixes the id of an unpacked Ukai, the one Surasura pins ----
const crypto = require('node:crypto');
// Surasura's app/services/ukai_pairing.py DEV_ID is this id (its test keeps a copy of the key): change both together
const PINNED_DEV_ID = 'anmealdhabopknliojdjdmpnlndimgac';
// Chrome's rule: the first 32 hex digits of sha256(the key's DER bytes), 0-f written as a-p
const idOf = (keyB64) => [...crypto.createHash('sha256').update(Buffer.from(keyB64, 'base64')).digest('hex').slice(0, 32)]
  .map((h) => String.fromCharCode(97 + parseInt(h, 16))).join('');

test('the manifest\'s key gives the id Surasura pins; it is a public key only, no private half beside it', () => {
  const src = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  assert.strictEqual(typeof src.key, 'string');
  assert.strictEqual(idOf(src.key), PINNED_DEV_ID);
  const pub = crypto.createPublicKey({ key: Buffer.from(src.key, 'base64'), format: 'der', type: 'spki' });
  assert.strictEqual(pub.asymmetricKeyType, 'rsa');
  assert.ok(!(src.permissions || []).includes('key'), '"key" is not a permission');
  for (const n of files.keys()) assert.ok(!/\.(pem|key|crx|p12|pfx)$/.test(n), n + ' should not ship');
  // nor anywhere in the folder (the private half lives in the keystore, outside every repo)
  const mine = [];
  const look = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (['.git', 'node_modules', 'dist'].includes(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) look(full);
      else if (/\.(pem|key|crx|p12|pfx)$/.test(e.name)) mine.push(full);
      else if (fs.statSync(full).size < 1e6 && /PRIVATE KEY-----/.test(fs.readFileSync(full, 'latin1'))) mine.push(full);
    }
  };
  look(root);
  assert.deepStrictEqual(mine.filter((f) => !f.endsWith('pack.test.js')), []);
});

test('the store zip leaves the key out (a store gives its own id); the rest of the manifest is unchanged', () => {
  const src = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  const shipped = JSON.parse(text('manifest.json'));
  assert.ok(!('key' in shipped));
  delete src.key;
  assert.deepStrictEqual(shipped, src);
  assert.ok(!text('manifest.json').includes('MIIB'), 'no trace of the key');
});

test('stripKey: a manifest without a key passes through the same', () => {
  const { stripKey } = require('../tools/pack.js');
  assert.deepStrictEqual(JSON.parse(stripKey('{"name": "鵜 Ukai", "version": "1"}')), { name: '鵜 Ukai', version: '1' });
  assert.strictEqual(stripKey('{"key": "x", "a": [1]}'), '{\n  "a": [\n    1\n  ]\n}\n');
});

test('no file sits in two content-script entries of one site: Chromium injects a file once a frame (the probe, 12-17)', () => {
  const m = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  const seen = new Map();
  for (const c of m.content_scripts) {
    for (const f of c.js) {
      for (const match of c.matches) {
        const key = match + ' ' + f;
        assert.ok(!seen.has(key), f + ' is in two entries for ' + match);
        seen.set(key, true);
      }
    }
  }
  assert.strictEqual(fs.readFileSync(path.join(root, 'src/yt_captions_ukai.js'), 'utf8'),
    fs.readFileSync(path.join(root, 'src/yt_captions.js'), 'utf8'), 'the Ukai world\'s copy is the same file');
});
