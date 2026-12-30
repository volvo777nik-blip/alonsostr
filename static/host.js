const key = location.hash.slice(1) || store.get('key', '') || prompt('Ключ ведущего') || '';
store.set('key', key); history.replaceState(null, '', '/host');
let room, settings = { layout: 'grid' }, twitchOn = false;
const status = t => $('#status').textContent = t;
deviceUI($('#devices'), () => { if (room) { room.replaceTracks(); selfState(); } }).catch(e => status('Нет доступа к камере/микрофону: ' + e.name));
const draw = () => { renderStage($('#stage'), room, settings, room.id);
  document.querySelectorAll('#stage audio').forEach(v => v.muted = v.parentElement.dataset.id === room.id); };
const btn = (text, cls, fn) => { const b = el('button', cls, text); b.onclick = fn; return b; };
const TOGGLES = [['twitch', 'Twitch-чат в OBS'], ['roomlock', 'Чат гостей выключен'], ['bg', 'Фон в OBS'], ['hostvoice', 'Мой голос через OBS-страницу']];
function toggles() {
  $('#toggles').replaceChildren(...TOGGLES.map(([k, t]) => btn(t, settings[k] ? 'on' : 'dark', () => room.send({ type: 'setting', key: k, value: !settings[k] }))),
    btn(settings.layout === 'grid' ? 'Раскладка: равные' : 'Раскладка: я крупно', 'dark', () => room.send({ type: 'setting', key: 'layout', value: settings.layout === 'grid' ? 'focus' : 'grid' })));
}
function lists(m) {
  if (document.activeElement?.type === 'range' && $('#guests').contains(document.activeElement)) return;
  $('#waiting').replaceChildren(...(m.waiting.length ? m.waiting.map(p => {
    const d = el('div', 'person'), r = el('div', 'row');
    r.append(btn('Впустить', 'on', () => room.send({ type: 'admit', id: p.id })), btn('Отклонить', 'pink', () => room.send({ type: 'kick', id: p.id })));
    d.append(el('b', '', p.name), r); return d; }) : ['Пусто']));
  const g = m.peers.filter(p => p.role === 'guest');
  $('#guests').replaceChildren(...(g.length ? g.map(p => {
    const d = el('div', 'person'), r = el('div', 'row'), s = el('input');
    s.type = 'range'; s.min = 0; s.max = 100; s.value = p.volume;
    s.onchange = () => { s.blur(); room.send({ type: 'volume', id: p.id, value: +s.value }); };
    r.append(btn(p.forced ? 'Разрешить микрофон' : 'Заглушить', p.forced ? 'pink' : 'dark', () => room.send({ type: 'mute', id: p.id, value: !p.forced })),
      btn('Выгнать', 'pink', () => room.send({ type: 'kick', id: p.id })));
    d.append(el('b', '', p.name), el('label', '', 'Громкость в эфире'), s, r); return d; }) : ['Никого']));
}
function selfState() {
  Media.apply();
  $('#mic').textContent = !Media.has('audio') ? 'Микрофона нет' : Media.muted ? 'Мой микрофон выкл' : 'Мой микрофон вкл';
  $('#cam').textContent = !Media.has('video') ? 'Камеры нет' : Media.camoff ? 'Моя камера выкл' : 'Моя камера вкл';
  room?.send(Media.self());
}
$('#join').onclick = () => {
  if (!Media.stream) return status('Подожди, проверяю устройства');
  $('#join').disabled = true; Media.ctx?.resume();
  room = new Room('host', { key, name: $('#name').value }, {
    welcome: m => { status('Ты в комнате'); $('#chat').replaceChildren(); m.history.forEach(h => roomLine($('#chat'), h));
      if (!twitchOn) { twitchOn = true; twitchChat(m.channel, $('#twitch')); } selfState(); },
    state: m => { settings = m.settings; lists(m); toggles(); draw(); },
    stream: () => draw(), chat: m => roomLine($('#chat'), m), clearchat: () => $('#chat').replaceChildren(),
    toast: m => status(m.text), meme: m => showMeme(m.meme),
    bye: m => { status(m.reason); store.set('key', ''); $('#join').disabled = false; },
    lost: () => status('Переподключаюсь…'),
  });
};
$('#mic').onclick = () => { Media.muted = !Media.muted; selfState(); };
$('#cam').onclick = () => { Media.camoff = !Media.camoff; selfState(); };
document.querySelectorAll('[data-meme]').forEach(b => b.onclick = () => room?.send({ type: 'meme', meme: b.dataset.meme }));
const copy = url => navigator.clipboard.writeText(url).then(() => status('Скопировано'), () => prompt('Скопируй', url));
$('#guestlink').onclick = () => copy(location.origin + '/');
$('#obslink').onclick = () => copy(location.origin + '/obs#' + key);
$('#chatlink').onclick = () => copy(location.origin + '/chat');
$('#clear').onclick = () => room?.send({ type: 'clearchat' });
$('#form').onsubmit = e => { e.preventDefault(); room?.send({ type: 'chat', text: $('#text').value }); $('#text').value = ''; };
