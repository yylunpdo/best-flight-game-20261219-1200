// Synthesised WebAudio: propeller hum tied to throttle, wind, ring chimes,
// touch-and-go thump, crash and a little harbour-band fanfare. No audio
// files, created lazily on the first user gesture; M mutes.
export class FlightAudio {
  constructor() { this.ctx = null; this.muted = false; }
  ensure() {
    if (this.ctx || typeof window === 'undefined') return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain(); this.master.gain.value = 0.5;
    this.master.connect(this.ctx.destination);
    // Propeller: two detuned saws through a lowpass, pitch follows throttle.
    this.propOsc = this.ctx.createOscillator(); this.propOsc.type = 'sawtooth';
    this.propOsc2 = this.ctx.createOscillator(); this.propOsc2.type = 'square';
    this.propFilter = this.ctx.createBiquadFilter(); this.propFilter.type = 'lowpass';
    this.propFilter.frequency.value = 420;
    this.propGain = this.ctx.createGain(); this.propGain.gain.value = 0;
    this.propOsc.connect(this.propFilter); this.propOsc2.connect(this.propFilter);
    this.propFilter.connect(this.propGain); this.propGain.connect(this.master);
    this.propOsc.start(); this.propOsc2.start();
    // Wind: looping filtered noise, gain follows airspeed.
    const len = this.ctx.sampleRate * 2, buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.wind = this.ctx.createBufferSource(); this.wind.buffer = buf; this.wind.loop = true;
    this.windFilter = this.ctx.createBiquadFilter(); this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 700; this.windFilter.Q.value = 0.6;
    this.windGain = this.ctx.createGain(); this.windGain.gain.value = 0;
    this.wind.connect(this.windFilter); this.windFilter.connect(this.windGain);
    this.windGain.connect(this.master); this.wind.start();
  }
  engine(throttle, speed, flying) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const on = flying && !this.muted;
    this.propOsc.frequency.setTargetAtTime(52 + throttle * 88, t, 0.08);
    this.propOsc2.frequency.setTargetAtTime(26 + throttle * 44, t, 0.08);
    this.propFilter.frequency.setTargetAtTime(300 + throttle * 700, t, 0.1);
    this.propGain.gain.setTargetAtTime(on ? 0.035 + throttle * 0.05 : 0, t, 0.12);
    this.windGain.gain.setTargetAtTime(on ? Math.min(0.09, speed / 1600) : 0, t, 0.2);
    this.windFilter.frequency.setTargetAtTime(420 + speed * 5, t, 0.2);
  }
  tone(freq, dur, type = 'sine', vol = 0.16, when = 0, slide = 0) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime + when;
    const o = this.ctx.createOscillator(), gn = this.ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
    gn.gain.setValueAtTime(vol, t);
    gn.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(gn); gn.connect(this.master); o.start(t); o.stop(t + dur + 0.02);
  }
  ring(quality) {
    const base = quality > 0.72 ? 1046 : 880;
    this.tone(base, 0.22, 'sine', 0.2); this.tone(base * 1.5, 0.34, 'sine', 0.16, 0.07);
    if (quality > 0.72) this.tone(base * 2, 0.4, 'triangle', 0.14, 0.14);
  }
  thump() { this.tone(90, 0.25, 'sine', 0.3, 0, -45); }
  stallWarn() { this.tone(1180, 0.09, 'square', 0.05); }
  crash() {
    this.tone(160, 0.7, 'sawtooth', 0.22, 0, -120);
    this.tone(70, 0.9, 'sine', 0.3, 0.05, -35);
  }
  fanfare() {
    [523, 659, 784, 1046, 784, 1046].forEach((f, i) =>
      this.tone(f, 0.32, 'triangle', 0.18, i * 0.13));
  }
  click() { this.tone(660, 0.06, 'triangle', 0.1); }
  toggleMute() { this.muted = !this.muted; return this.muted; }
}
