let settings = { layout: 'grid', bg: true, twitch: true }, started = false;
function draw() {
  renderStage($('#stage'), room, settings);
  for (const p of room.roster) {
    const v = $(`#stage [data-id="${p.id}"] video`);
    if (!v) continue;
    v.muted = p.muted || (p.role === 'host' && !settings.hostvoice);
    v.volume = p.volume / 100;
  }
}
const room = new Room('obs', { key: location.hash.slice(1) }, {
  welcome: m => { $('#room').replaceChildren(); m.history.slice(-8).forEach(h => roomLine($('#room'), h));
    if (!started) { started = true; twitchChat(m.channel, $('#twitch')); } },
  state: m => { settings = m.settings; document.body.classList.toggle('brand', settings.bg);
    $('#wrap').classList.toggle('nochat', !settings.twitch); draw(); },
  stream: () => draw(), chat: m => roomLine($('#room'), m), clearchat: () => $('#room').replaceChildren(),
  meme: m => showMeme(m.meme), bye: m => document.body.append(el('div', 'toast', m.reason)),
});
