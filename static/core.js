'use strict';
const $ = s => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('al_' + k)) ?? d; } catch { return d; } },
                set(k, v) { try { localStorage.setItem('al_' + k, JSON.stringify(v)); } catch {} } };

/* ---------- камера и микрофон ---------- */
const Media = {
  stream: null, raw: null, ctx: null, gain: null, gate: null, analyser: null, muted: false, forced: false, camoff: false,
  opts: Object.assign({ mic: '', cam: '', ns: true, ec: true, agc: true, gain: 100, gate: 0 }, store.get('opts', {})),
  async start() {
    const o = this.opts;
    const get = (mic, cam) => navigator.mediaDevices.getUserMedia({
      audio: { deviceId: mic ? { exact: mic } : undefined, noiseSuppression: o.ns, echoCancellation: o.ec, autoGainControl: o.agc },
      video: { deviceId: cam ? { exact: cam } : undefined, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } } });
    this.raw?.getTracks().forEach(t => t.stop());
    try { this.raw = await get(o.mic, o.cam); }
    catch (e) { if (e.name !== 'OverconstrainedError' && e.name !== 'NotFoundError') throw e; this.raw = await get('', ''); }
    if (!this.ctx) {
      this.ctx = new AudioContext();
      await this.ctx.audioWorklet.addModule('/static/gate-worklet.js');
      this.gain = this.ctx.createGain(); this.gate = new AudioWorkletNode(this.ctx, 'gate');
      this.analyser = this.ctx.createAnalyser(); this.analyser.fftSize = 512;
      this.dest = this.ctx.createMediaStreamDestination();
      this.gain.connect(this.analyser); this.gain.connect(this.gate); this.gate.connect(this.dest);
    }
    this.ctx.resume();
    this.source?.disconnect();
    this.source = this.ctx.createMediaStreamSource(new MediaStream(this.raw.getAudioTracks()));
    this.source.connect(this.gain);
    this.stream = new MediaStream([this.dest.stream.getAudioTracks()[0], this.raw.getVideoTracks()[0]]);
    this.apply();
  },
  apply() {
    if (!this.stream) return;
    this.gain.gain.value = this.opts.gain / 100;
    this.gate.port.postMessage(this.opts.gate / 1000);
    this.stream.getAudioTracks()[0].enabled = !(this.muted || this.forced);
    this.stream.getVideoTracks()[0].enabled = !this.camoff;
  },
  level() {
    if (!this.analyser) return 0;
    const a = new Float32Array(this.analyser.fftSize); this.analyser.getFloatTimeDomainData(a);
    return Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);
  }
};

/* Панель настроек устройств */
async function deviceUI(box, onChange) {
  box.innerHTML = `
    <video class="preview" autoplay muted playsinline></video>
    <label>Камера<select data-k="cam"></select></label>
    <label>Микрофон<select data-k="mic"></select></label>
    <div class="meter"><i></i><b></b></div>
    <label>Громкость микрофона <output></output><input type="range" data-k="gain" min="0" max="200"></label>
    <label>Шумовой порог (0 — выкл.) <output></output><input type="range" data-k="gate" min="0" max="100"></label>
    <label class="check"><input type="checkbox" data-k="ns"> Шумоподавление</label>
    <label class="check"><input type="checkbox" data-k="ec"> Эхоподавление</label>
    <label class="check"><input type="checkbox" data-k="agc"> Авто-уровень громкости</label>`;
  const video = box.querySelector('video'), bar = box.querySelector('.meter i'), mark = box.querySelector('.meter b');
  const restart = async () => {
    await Media.start(); video.srcObject = Media.stream;
    for (const [k, kind] of [['cam', 'videoinput'], ['mic', 'audioinput']]) {
      const sel = box.querySelector(`[data-k=${k}]`);
      const list = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === kind);
      sel.replaceChildren(...list.map(d => new Option(d.label || kind, d.deviceId)));
      const cur = Media.raw.getTracks().find(t => t.kind === kind.replace('input', ''))?.getSettings().deviceId;
      if (cur) sel.value = cur;
    }
    onChange?.();
  };
  box.querySelectorAll('[data-k]').forEach(i => {
    const k = i.dataset.k, out = i.parentElement.querySelector('output');
    if (i.type === 'checkbox') i.checked = Media.opts[k]; else if (i.type === 'range') i.value = Media.opts[k];
    if (out) out.textContent = i.value;
    i.addEventListener(i.type === 'range' ? 'input' : 'change', async () => {
      Media.opts[k] = i.type === 'checkbox' ? i.checked : i.type === 'range' ? +i.value : i.value;
      store.set('opts', Media.opts);
      if (out) out.textContent = i.value;
      if (i.type === 'range') Media.apply(); else await restart();
    });
  });
  setInterval(() => { bar.style.width = Math.min(100, Media.level() * 500) + '%'; mark.style.left = Math.min(100, Media.opts.gate / 2) + '%'; }, 80);
  await restart();
}

/* ---------- комната: сигналинг + WebRTC ---------- */
class Room {
  constructor(role, info, on) {
    this.role = role; this.info = info; this.on = on; this.peers = new Map(); this.roster = []; this.dead = false;
    this.connect();
    setInterval(() => this.send({ type: 'ping' }), 20000);
  }
  connect() {
    this.reset();
    this.ws = new WebSocket(location.origin.replace(/^http/, 'ws') + '/ws');
    this.ws.onopen = () => this.send({ type: 'join', role: this.role, ...this.info });
    let queue = Promise.resolve();            // сообщения строго по очереди
    this.ws.onmessage = e => { queue = queue.then(() => this.recv(JSON.parse(e.data))).catch(console.error); };
    this.ws.onclose = () => { if (!this.dead) { this.on.lost?.(); setTimeout(() => this.connect(), 2000); } };
  }
  send(m) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify(m)); }
  reset() { this.peers.forEach(p => p.pc.close()); this.peers.clear(); }
  async recv(m) {
    if (m.type === 'welcome') { this.id = m.id; this.seq = m.seq; this.ice = m.ice; }
    if (m.type === 'bye') { this.dead = true; this.reset(); }
    if (m.type === 'signal') return this.signal(m.from, m.data);
    if (m.type === 'state') { this.roster = m.peers; this.sync(); }
    this.on[m.type]?.(m);
  }
  initiates(o) { return this.role === 'obs' ? false : o.role === 'obs' ? true : this.seq > o.seq; }
  sync() {
    const ids = new Set(this.roster.map(p => p.id));
    this.peers.forEach((p, id) => { if (!ids.has(id)) { p.pc.close(); this.peers.delete(id); this.on.gone?.(id); } });
    for (const o of this.roster) if (o.id !== this.id && !this.peers.has(o.id) && this.initiates(o)) this.offer(o.id);
  }
  peer(id) {
    let p = this.peers.get(id);
    if (p) return p;
    const pc = new RTCPeerConnection({ iceServers: this.ice });
    p = { pc, pending: [], stream: new MediaStream() };
    this.peers.set(id, p);
    pc.onicecandidate = e => e.candidate && this.send({ type: 'signal', to: id, data: { candidate: e.candidate } });
    pc.ontrack = e => { p.stream.addTrack(e.track); this.on.stream?.(id, p.stream); };
    pc.onconnectionstatechange = () => {
      const o = this.roster.find(r => r.id === id);
      if (pc.connectionState === 'failed' && o && this.initiates(o)) this.offer(id, true);
    };
    const other = this.roster.find(r => r.id === id);
    if (Media.stream && this.role !== 'obs') Media.stream.getTracks().forEach(t => pc.addTrack(t, Media.stream));
    p.toObs = other?.role === 'obs';
    return p;
  }
  async offer(id, iceRestart = false) {
    const p = this.peer(id);
    await p.pc.setLocalDescription(await p.pc.createOffer({ iceRestart }));
    this.send({ type: 'signal', to: id, data: { sdp: p.pc.localDescription } });
    this.limit(p);
  }
  async signal(from, data) {
    const p = this.peer(from);
    if (data.sdp) {
      await p.pc.setRemoteDescription(data.sdp);
      for (const c of p.pending.splice(0)) await p.pc.addIceCandidate(c).catch(() => {});
      if (data.sdp.type === 'offer') {
        await p.pc.setLocalDescription(await p.pc.createAnswer());
        this.send({ type: 'signal', to: from, data: { sdp: p.pc.localDescription } });
      }
      this.limit(p);
    } else if (data.candidate) {
      if (p.pc.remoteDescription) await p.pc.addIceCandidate(data.candidate).catch(() => {});
      else p.pending.push(data.candidate);
    }
  }
  /* ограничиваем битрейт, чтобы не лагало: OBS получает лучшее качество */
  limit(p) {
    for (const s of p.pc.getSenders()) {
      if (s.track?.kind !== 'video') continue;
      const prm = s.getParameters();
      if (!prm.encodings?.length) continue;
      prm.encodings[0].maxBitrate = p.toObs ? 2500000 : 800000;
      prm.encodings[0].scaleResolutionDownBy = p.toObs ? 1 : 2;
      s.setParameters(prm).catch(() => {});
    }
  }
  replaceTracks() {
    this.peers.forEach(p => p.pc.getSenders().forEach(s => {
      const t = Media.stream?.getTracks().find(t => t.kind === s.track?.kind);
      if (t) s.replaceTrack(t);
    }));
  }
}

/* ---------- сцена с камерами ---------- */
function renderStage(stage, room, settings, selfId) {
  const people = room.roster.filter(p => p.role !== 'obs');
  stage.dataset.n = people.length; stage.dataset.layout = settings.layout;
  const keep = new Set();
  for (const p of people) {
    let t = stage.querySelector(`[data-id="${p.id}"]`);
    if (!t) {
      t = el('div', 'tile'); t.dataset.id = p.id;
      const v = el('video'); v.autoplay = true; v.playsInline = true;
      t.append(v, el('img', 'off'), el('div', 'name'));
      t.querySelector('.off').src = '/static/img/dog.jpg';
      stage.append(t);
    }
    keep.add(t);
    t.classList.toggle('host', p.role === 'host');
    t.classList.toggle('camoff', p.camoff);
    t.querySelector('.name').textContent = (p.role === 'host' ? '👑 ' : '') + p.name + (p.muted ? ' 🔇' : '');
    const v = t.querySelector('video'), src = p.id === selfId ? Media.stream : room.peers.get(p.id)?.stream;
    if (src && v.srcObject !== src) { v.srcObject = src; v.play().catch(() => {}); }
  }
  [...stage.children].forEach(t => { if (!keep.has(t)) t.remove(); });
}

/* ---------- чаты ---------- */
function addLine(box, node) {
  box.append(node);
  while (box.children.length > 60) box.firstChild.remove();
  box.scrollTop = box.scrollHeight;
}
function roomLine(box, m) {
  const d = el('div', 'msg ' + m.role); d.append(el('b', '', m.name), document.createTextNode(m.text)); addLine(box, d);
}
/* Чат Twitch: читаем анонимно, без токенов и без iframe, фон прозрачный */
function twitchChat(channel, box) {
  channel = channel.toLowerCase().replace(/[^a-z0-9_]/g, '');
  const ws = new WebSocket('wss://irc-ws.chat.twitch.tv:443');
  ws.onopen = () => { ws.send('CAP REQ :twitch.tv/tags twitch.tv/commands'); ws.send('NICK justinfan' + (10000 + Math.floor(Math.random() * 80000))); ws.send('JOIN #' + channel); };
  ws.onclose = () => setTimeout(() => twitchChat(channel, box), 3000);
  ws.onmessage = e => e.data.split('\r\n').filter(Boolean).forEach(line => {
    if (line.startsWith('PING')) return ws.send('PONG :tmi.twitch.tv');
    const x = line.match(/^(?:@(\S+) )?(?::(\S+) )?([A-Z]+) #\S+(?: :(.*))?$/);
    if (!x) return;
    const tags = Object.fromEntries((x[1] || '').split(';').map(t => t.split('=')));
    const cmd = x[3]; let text = x[4] || '';
    if (cmd === 'CLEARMSG') return box.querySelector(`[data-msg="${CSS.escape(tags['target-msg-id'] || '')}"]`)?.remove();
    if (cmd === 'CLEARCHAT') return text ? box.querySelectorAll(`[data-user="${CSS.escape(text)}"]`).forEach(n => n.remove()) : box.replaceChildren();
    if (cmd !== 'PRIVMSG') return;
    const user = (x[2] || '').split('!')[0];
    text = text.replace(/^\u0001ACTION (.*)\u0001$/, '$1');
    const d = el('div', 'msg'); d.dataset.msg = tags.id || ''; d.dataset.user = user;
    const b = el('b', '', tags['display-name'] || user);
    b.style.color = /^#[0-9a-f]{6}$/i.test(tags.color) ? tags.color : '#bf94ff';
    d.append(b);
    const chars = Array.from(text), emotes = [];
    for (const part of (tags.emotes || '').split('/').filter(Boolean)) {
      const [id, pos] = part.split(':');
      for (const r of pos.split(',')) { const [a, z] = r.split('-').map(Number); emotes.push({ id, a, z }); }
    }
    let i = 0;
    for (const m of emotes.sort((p, q) => p.a - q.a)) {
      d.append(chars.slice(i, m.a).join(''));
      const img = el('img'); img.src = `https://static-cdn.jtvnw.net/emoticons/v2/${encodeURIComponent(m.id)}/default/dark/2.0`;
      d.append(img); i = m.z + 1;
    }
    d.append(chars.slice(i).join(''));
    addLine(box, d);
  });
}

/* ---------- мемы ---------- */
const MEMES = { tea: ['Опять про чай забыл', 'dog'], gomel: ['На день города в Гомеле самого рыжего…', 'roma2'],
                salam: ['Салам, Алексус!', 'roma4'], vsem: ['Всем Алонсо!', 'roma3'], dog: ['🐶', 'dog'] };
function showMeme(key) {
  const [text, img] = MEMES[key] || [];
  if (!text) return;
  $('.meme')?.remove();
  const m = el('div', 'meme'), i = el('img'); i.src = `/static/img/${img}.jpg`;
  m.append(i, el('span', '', text)); document.body.append(m);
  setTimeout(() => m.remove(), 4500);
}
