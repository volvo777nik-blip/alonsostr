// Шумовой порог: тише порога — тишина (с плавным открытием и удержанием).
class Gate extends AudioWorkletProcessor {
  constructor() { super(); this.th = 0; this.g = 1; this.hold = 0; this.port.onmessage = e => this.th = e.data; }
  process([inp], [out]) {
    if (!inp.length) return true;
    let s = 0; for (const v of inp[0]) s += v * v;
    if (Math.sqrt(s / inp[0].length) >= this.th) this.hold = sampleRate * 0.25; else this.hold -= inp[0].length;
    const target = this.hold > 0 ? 1 : 0;
    for (let i = 0; i < out[0].length; i++) {
      this.g += (target - this.g) * (target ? 0.01 : 0.001);
      for (let c = 0; c < out.length; c++) out[c][i] = (inp[c] || inp[0])[i] * this.g;
    }
    return true;
  }
}
registerProcessor('gate', Gate);
