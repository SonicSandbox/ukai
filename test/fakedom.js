// A small DOM for the popup's tests (no browser): enough for ui/hint.js and the popup's boxes. `words(el)` is an
// element's own words without its ? mark; `hintOf(el)` the line behind its ?. `document.fire(type, ev)` runs the
// listeners added for `type` (a keydown's `preventDefault` noted on the event).
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function makeDom() {
  const text = (t) => ({ nodeType: 3, textContent: String(t) });
  const mk = (tag) => {
    const e = { tagName: tag, children: [], hidden: false, className: '', disabled: false, dataset: {}, attrs: {}, style: {} };
    // as a browser: setting textContent leaves one text node
    Object.defineProperty(e, 'textContent', {
      enumerable: true,
      get: () => e.children.map((c) => c.textContent).join(''),
      set: (v) => { e.children = String(v) ? [text(v)] : []; },
    });
    const wrap = (c) => (typeof c === 'string' ? text(c) : c);
    e.replaceChildren = (...c) => { e.children = c.map(wrap); };
    e.append = (...c) => { e.children.push(...c.map(wrap)); };
    e.appendChild = (c) => { e.children.push(c); return c; };
    e.prepend = (...c) => { e.children.unshift(...c.map(wrap)); };
    e.after = (x) => { e.afterIt = x; };
    e.setAttribute = (k, v) => { e.attrs[k] = String(v); };
    e.getAttribute = (k) => (k in e.attrs ? e.attrs[k] : null);
    e.focus = () => { document.activeElement = e; };
    e.contains = (x) => x === e || e.children.some((c) => c.contains && c.contains(x));
    e.classList = { contains: (c) => e.className.split(' ').includes(c) };
    return e;
  };
  const els = {};
  const document = {
    getElementById: (id) => (els[id] = els[id] || mk('div')),
    createElement: mk, createTextNode: text, body: mk('body'), documentElement: mk('html'), activeElement: null,
    listeners: {},
    addEventListener: (type, fn) => { (document.listeners[type] = document.listeners[type] || []).push(fn); },
    fire: (type, ev) => {
      const e = Object.assign({ defaultPrevented: false, target: document.activeElement }, ev);
      e.preventDefault = () => { e.defaultPrevented = true; };
      for (const fn of document.listeners[type] || []) fn(e);
      return e;
    },
  };
  return { document, els, mk };
}

// ui/hint.js run in `ctx` (its self.UkaiHint)
function loadHint(ctx) {
  ctx.addEventListener = ctx.addEventListener || (() => {});
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ui', 'hint.js'), 'utf8'), ctx, { filename: 'hint.js' });
}

const words = (el) => el.children.filter((c) => c.nodeType === 3).map((c) => c.textContent).join('');
const hintOf = (el) => { const q = el.children.find((c) => c.className === 'q'); return q ? q.dataset.hint : null; };
// every element under `el`, depth first
const all = (el) => [el].concat(...(el.children || []).filter((c) => c.tagName).map(all));

module.exports = { makeDom, loadHint, words, hintOf, all };
