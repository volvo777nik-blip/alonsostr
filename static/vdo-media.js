/* Видео и звук через VDO.Ninja. Сервер остаётся для очереди, чатов и настроек.
   Чтобы вернуть свою связь, убери этот файл из host.html, index/guest и obs.html. */
const VDO = 'https://vdo.ninja/';
let vdoRoom = null, vdoKey = '';
const onWelcome = Room.prototype.reset;
Room.prototype.offer = async function () {};                       // прямые соединения больше не строим
Room.prototype.reset = function () {
  onWelcome.call(this);
  document.querySelectorAll('#stage').forEach(s => s.replaceChildren());   // кик/выход: камера отключается
};
Room.prototype.replaceTracks = function () {                       // сменили камеру или микрофон
  const own = document.querySelector('#stage iframe[data-own]'); own?.closest('.tile').remove();
};
const tell = (f, msg) => f.contentWindow?.postMessage(msg, VDO.slice(0, -1));
function vdoUrl(id, own) {
  const q = new URLSearchParams({ [own ? 'push' : 'view']: vdoKey + id, password: vdoKey });
  if (own) for (const [name, kind] of [['videodevice', 'video'], ['audiodevice', 'audio']]) {
    const track = Media.raw?.getTracks().find(t => t.kind === kind);
    if (!track) q.set(name, '0');              // устройство по имени не выбираем: берётся системное
  }
  return VDO + '?' + q + '&cleanoutput&transparent&autostart' + (own ? '&webcam' : '');
}
function syncTile(t, p) {
  const f = t.querySelector('iframe');
  if (f.dataset.own) { tell(f, { mic: !(Media.muted || Media.forced) }); tell(f, { camera: !Media.camoff }); }
  else { const a = t.querySelector('audio'); tell(f, { volume: a.muted ? 0 : a.volume }); }
}
function renderStage(stage, room, settings, selfId) {
  const people = room.roster.filter(p => p.role !== 'obs'), keep = new Set();
  stage.dataset.n = people.length; stage.dataset.layout = settings.layout;
  for (const p of people) {
    let t = stage.querySelector(`[data-id="${p.id}"]`);
    if (!t) {
      t = el('div', 'tile'); t.dataset.id = p.id;
      const own = p.id === selfId, f = el('iframe'), a = el('audio');
      f.allow = 'camera; microphone; autoplay';
      if (own) { f.dataset.own = 1; Media.raw?.getTracks().forEach(x => x.stop()); }  // камеру забирает VDO
      f.src = vdoUrl(p.id, own);
      f.onload = () => [1000, 4000].forEach(ms => setTimeout(() => syncTile(t, p), ms));
      a.onvolumechange = () => syncTile(t, p);                     // ползунки громкости пульта и OBS
      const off = el('img', 'off'); off.src = '/static/img/dog.jpg';
      t.append(f, a, off, el('div', 'name'));
      stage.append(t);
    }
    keep.add(t);
    for (const c of ['camoff', 'mirror']) t.classList.toggle(c, !!p[c]);
    t.classList.toggle('host', p.role === 'host');
    t.querySelector('.name').textContent = (p.role === 'host' ? '👑 ' : '') + p.name + (p.muted ? ' 🔇' : '');
    syncTile(t, p);
  }
  [...stage.children].forEach(t => { if (!keep.has(t)) t.remove(); });
  if (!watched.has(stage)) { watched.add(stage); new ResizeObserver(() => layoutStage(stage)).observe(stage); }
  layoutStage(stage);
}
addEventListener('DOMContentLoaded', () => document.head.insertAdjacentHTML('beforeend',
  '<style>.tile iframe{width:100%;height:100%;border:0}.tile.mirror iframe{transform:scaleX(-1)}.tile .off{position:absolute;inset:0}</style>'));
