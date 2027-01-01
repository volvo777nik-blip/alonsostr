let settings = { layout: 'grid', bg: true, twitch: true }, started = false;
function draw() {
  renderStage($('#stage'), room, settings);
  for (const p of room.roster) {
    const v = $(`#stage [data-id="${p.id}"] audio`);
    if (!v) continue;
    v.muted = p.muted || (p.role === 'host' && !settings.hostvoice);
    v.volume = p.volume / 100;
  }
}
/* адрес /obs?stats#КЛЮЧ показывает на плитках качество и путь связи */
if (new URLSearchParams(location.search).has('stats')) setInterval(async () => {
  for (const [id, p] of room.peers) {
    const name = $(`#stage [data-id="${id}"] .name`); if (!name) continue;
    const all = await p.pc.getStats(); let v, pair;
    all.forEach(r => { if (r.type === 'inbound-rtp' && r.kind === 'video') v = r; if (r.type === 'transport') pair = all.get(r.selectedCandidatePairId); });
    const relay = pair && [pair.localCandidateId, pair.remoteCandidateId].some(c => all.get(c)?.candidateType === 'relay');
    const kbps = v ? Math.round((v.bytesReceived - (p.bytes || v.bytesReceived)) * 8 / 2000) : 0; p.bytes = v?.bytesReceived;
    name.textContent = `${v?.frameWidth || 0}×${v?.frameHeight || 0} · ${v?.framesPerSecond || 0} к/с · ${kbps} кбит/с · ${relay ? 'через TURN' : 'напрямую'}`;
  }
}, 2000);
/* запас по задержке в OBS: успевают дойти потерянные пакеты */
setInterval(() => room.peers.forEach(p => p.pc.getReceivers().forEach(r => { if ('jitterBufferTarget' in r) r.jitterBufferTarget = 800; })), 2000);
const room = new Room('obs', { key: location.hash.slice(1) }, {
  welcome: m => { $('#room').replaceChildren(); m.history.slice(-8).forEach(h => roomLine($('#room'), h));
    if (!started) { started = true; twitchChat(m.channel, $('#twitch')); } },
  state: m => { settings = m.settings; document.body.classList.toggle('brand', settings.bg);
    $('#wrap').classList.toggle('nochat', !settings.twitch); draw(); },
  stream: () => draw(), chat: m => roomLine($('#room'), m), clearchat: () => $('#room').replaceChildren(),
  meme: m => showMeme(m.meme), bye: m => document.body.append(el('div', 'toast', m.reason)),
});
