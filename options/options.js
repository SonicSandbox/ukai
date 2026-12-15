const el = (id) => document.getElementById(id);
async function show() {
  const { token } = await chrome.storage.local.get('token');
  el('state').textContent = token ? 'Connected to Surasura.' : 'Not connected. Open Ukai and press Connect.';
  el('forget').hidden = !token;
}
el('forget').onclick = async () => {
  await chrome.storage.local.remove('token');
  el('msg').textContent = 'Disconnected here. (Surasura keeps its side until you press Forget Ukai there.)';
  show();
};
// Record by itself (off unless ticked). Ticking it again starts afresh: no back-off left from earlier windows.
el('autoRecord').onchange = async () => {
  await chrome.storage.local.set({ autoRecord: el('autoRecord').checked });
  await chrome.storage.local.remove('autoBackoff');
};
chrome.storage.local.get('autoRecord').then((o) => { el('autoRecord').checked = !!o.autoRecord; });
chrome.storage.onChanged.addListener((ch) => { if ('token' in ch) show(); }); // paired, or a 401 removed it
show();
