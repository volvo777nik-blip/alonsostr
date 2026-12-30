let room, settings = { layout: 'grid' };
const status = t => $('#status').textContent = t;
deviceUI($('#devices'), () => { if (room?.id) { room.replaceTracks(); selfState(); } })
  .catch(e => status('Нет доступа к камере или микрофону (' + e.name + '). Разреши его в браузере и обнови страницу.'));
$('#name').value = store.get('name', '');
const volume = () => document.querySelectorAll('#stage video').forEach(v => {
  const self = v.parentElement.dataset.id === room.id; v.muted = self; v.volume = $('#vol').value / 100; });
const toSetup = () => { $('#live').hidden = true; $('#setup').hidden = false; $('#setup section').prepend($('#devices')); };
const draw = () => { renderStage($('#stage'), room, settings, room.id); volume(); };
function selfState() {
  Media.apply();
  $('#mic').textContent = !Media.has('audio') ? 'Микрофона нет' : Media.forced ? 'Выключен ведущим' : Media.muted ? 'Микрофон выкл' : 'Микрофон вкл';
  $('#cam').textContent = !Media.has('video') ? 'Камеры нет' : Media.camoff ? 'Камера выкл' : 'Камера вкл';
  room.send(Media.self());
}
$('#join').onclick = () => {
  if (!Media.stream) return status('Подожди, проверяю устройства.');
  store.set('name', $('#name').value); $('#join').disabled = true; Media.ctx?.resume();
  room = new Room('guest', { name: $('#name').value }, {
    waiting: () => { status('Ты в очереди. Жди, пока ведущий впустит.'); toSetup(); },
    welcome: m => { Media.forced = false; $('#setup').hidden = true; $('#live').hidden = false; $('#settings').append($('#devices'));
      $('#chat').replaceChildren(); m.history.forEach(h => roomLine($('#chat'), h)); selfState(); },
    state: m => { settings = m.settings; $('#text').disabled = m.settings.roomlock;
      $('#text').placeholder = m.settings.roomlock ? 'Ведущий выключил чат' : 'Написать…'; draw(); },
    stream: () => draw(), chat: m => roomLine($('#chat'), m), clearchat: () => $('#chat').replaceChildren(),
    forcemute: m => { Media.forced = m.value; selfState(); },
    meme: m => showMeme(m.meme),
    bye: m => { Media.forced = false; toSetup(); status(m.reason); $('#join').disabled = false; },
    lost: () => status('Связь потеряна, переподключаюсь…'),
  });
};
$('#mic').onclick = () => { Media.muted = !Media.muted; selfState(); };
$('#cam').onclick = () => { Media.camoff = !Media.camoff; selfState(); };
$('#gear').onclick = () => $('#settings').hidden = !$('#settings').hidden;
$('#leave').onclick = () => location.reload();
$('#vol').oninput = () => volume();
$('#form').onsubmit = e => { e.preventDefault(); room.send({ type: 'chat', text: $('#text').value }); $('#text').value = ''; };
