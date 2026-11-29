// Hexfront sound: an original asteroid-belt loop and the game's sound effects,
// all synthesised live with the Web Audio API. No audio files, nothing fetched.
//
// Browsers only start audio after a press, a click or a key on the page itself,
// so the TV calls unlock() on every input until the audio context is running.
// Without Web Audio (Node, jsdom, old browsers) every call quietly does nothing.

export const MODES = ['on', 'effects', 'off'];
export const MODE_LABELS = { on: 'Sound: On', effects: 'Sound: Effects only', off: 'Sound: Off' };

const BPM = 84;
const STEP = 60 / BPM / 4; // one sixteenth note
const BAR = 16; // steps per bar
const SECTION_BARS = 8;
const SECTION_STEPS = BAR * SECTION_BARS;
// Measured offline: music about -28 dBFS RMS, effects peaking 8 to 20 dB above it.
const MUSIC_GAIN = 0.45; // kept low so it sits under conversation
const FX_GAIN = 1;
const hz = (n) => 440 * 2 ** ((n - 69) / 12);

// ---------- the tune ("Drift", D minor) ----------

// Bass note and pad voicing per chord, as MIDI numbers. The bass sits around
// 100-150 Hz so small TV speakers still carry it; a sine an octave down adds weight.
const CH = {
  Dm9: { bass: 50, pad: [53, 57, 60, 64] },
  Bbmaj7: { bass: 46, pad: [53, 57, 62] },
  Gm9: { bass: 43, pad: [53, 58, 62, 69] },
  Gm7: { bass: 43, pad: [53, 58, 62] },
  Asus4: { bass: 45, pad: [52, 57, 62] },
  A: { bass: 45, pad: [52, 57, 61] },
  Fmaj7: { bass: 41, pad: [57, 60, 64] },
  Cadd9: { bass: 48, pad: [55, 60, 62, 64] },
  C: { bass: 48, pad: [52, 55, 60] },
  Ebmaj7: { bass: 51, pad: [55, 58, 62] },
};
// Arpeggio notes: the pad an octave up, topped up to four notes.
const ARP_NOTES = Object.fromEntries(Object.entries(CH).map(([k, { pad }]) => {
  const up = pad.map((n) => n + 12);
  return [k, up.length >= 4 ? up : [...up, pad[0] + 24]];
}));

// One chord per bar, 8 bars per section.
const DRIFT = ['Dm9', 'Dm9', 'Bbmaj7', 'Bbmaj7', 'Gm9', 'Gm9', 'Asus4', 'A'];
const BEACON = ['Fmaj7', 'Cadd9', 'Dm9', 'Bbmaj7', 'Gm7', 'C', 'Asus4', 'A'];
const DEEP = ['Bbmaj7', 'Bbmaj7', 'Dm9', 'Dm9', 'Ebmaj7', 'Ebmaj7', 'Asus4', 'A'];

// Arpeggio patterns over a bar: index into the chord's four notes, -1 = rest.
const ARP_SPARSE = [0, -1, -1, 2, -1, -1, 1, -1, 3, -1, -1, 2, -1, -1, 1, -1];
const ARP_FLOW = [0, -1, 1, 2, -1, 3, 2, -1, 1, -1, 2, 3, -1, 2, 1, -1];
const ARP_TURN = [0, 1, 2, 3, -1, -1, 2, -1, 1, 2, 3, -1, -1, 2, -1, 1];
const ARP_DEEP = [0, -1, -1, -1, -1, -1, 2, -1, -1, -1, -1, -1, 3, -1, -1, -1];

// Pulse bass accents over a bar (0 = rest), a gentle 3-3-2 lilt.
const PULSE = [1, 0, 0, 0.55, 0, 0, 0.7, 0, 0.9, 0, 0, 0.55, 0, 0, 0.6, 0];

// Lead lines: [step within the section, MIDI note, length in steps].
const lead = (notes) => new Map(notes.map(([s, n, len]) => [s, [n, len]]));
const LEAD_A = lead([
  [4, 69, 4], [8, 74, 6], [14, 76, 2],
  [16, 77, 8], [24, 76, 4], [28, 74, 4],
  [32, 72, 8], [40, 74, 4], [44, 77, 4],
  [48, 81, 12], [60, 79, 4],
  [64, 77, 6], [70, 74, 2], [72, 70, 8],
  [80, 69, 4], [84, 70, 4], [88, 74, 8],
  [96, 76, 8], [104, 74, 8],
  [112, 73, 12],
]);
const LEAD_B = lead([
  [4, 76, 4], [8, 77, 4], [12, 81, 4],
  [16, 79, 8], [24, 76, 8],
  [32, 77, 4], [36, 76, 4], [40, 74, 4], [44, 72, 4],
  [48, 74, 12],
  [64, 70, 4], [68, 74, 4], [72, 79, 8],
  [80, 76, 6], [86, 79, 2], [88, 77, 4], [92, 76, 4],
  [96, 74, 8], [104, 76, 8],
  [112, 73, 4], [116, 76, 4], [120, 69, 8],
]);

// The loop: a drifting intro, the tune, a brighter bridge, a deep-space
// breakdown with sonar pings, then the arpeggio alone again. Three of the five
// sections have no lead so a long game doesn't wear on anyone.
const SECTIONS = [
  { prog: DRIFT, arp: ARP_SPARSE, lead: null, drums: 0, bass: 'swell', ping: false },
  { prog: DRIFT, arp: ARP_FLOW, lead: LEAD_A, drums: 1, bass: 'pulse', ping: false },
  { prog: BEACON, arp: ARP_FLOW, lead: LEAD_B, drums: 2, bass: 'pulse', ping: false },
  { prog: DEEP, arp: ARP_DEEP, lead: null, drums: 0, bass: 'swell', ping: true },
  { prog: DRIFT, arp: ARP_TURN, lead: null, drums: 1, bass: 'pulse', ping: false },
];
const LOOP_STEPS = SECTION_STEPS * SECTIONS.length;
export const LOOP_SECONDS = LOOP_STEPS * STEP;

// Dice totals 2..12 as a rising D minor pentatonic note.
const ROLL_NOTES = [62, 65, 67, 69, 72, 74, 77, 79, 81, 84, 86];

class Sound {
  constructor(w) {
    this.w = w || null;
    this.AC = (w && (w.AudioContext || w.webkitAudioContext)) || null;
    this.ctx = null;
    this.mode = 'on';
    this.step = 0;
    this.stepsScheduled = 0;
    this.nextTime = 0;
    this.timer = null;
    this.padFresh = true; // start a pad on the next bar even mid-chord
    this.onChange = null; // called when running() or the mode may have changed
    this.onError = null; // a sound must never break the game; tests listen here
  }

  available() { return !!this.AC; }
  running() { return !!this.ctx && this.ctx.state === 'running'; }

  // Call from any input on the TV page. Creates the context the first time and
  // asks it to resume until the browser lets it run.
  unlock() {
    if (!this.AC || this.mode === 'off') return;
    if (!this.ctx && !this.build()) return;
    if (this.ctx.state !== 'running' && this.ctx.resume) {
      try {
        const p = this.ctx.resume();
        if (p && p.then) p.then(() => this.changed(), () => {});
      } catch { /* try again on the next input */ }
    }
    if (!this.timer) {
      const w = this.w;
      this.timer = w && w.setInterval ? w.setInterval(() => this.schedule(), 50) : setInterval(() => this.schedule(), 50);
    }
  }

  build() {
    let c;
    try { c = new this.AC(); } catch { this.AC = null; return false; }
    this.ctx = c;
    c.onstatechange = () => this.changed();
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 12;
    comp.ratio.value = 3;
    comp.attack.value = 0.01;
    comp.release.value = 0.25;
    comp.connect(c.destination);
    this.music = c.createGain(); // set by the mode
    this.duckGain = c.createGain(); // dips under the end-of-game fanfare
    this.fx = c.createGain();
    this.music.connect(this.duckGain);
    this.duckGain.connect(comp);
    this.fx.connect(comp);
    // A dark dotted-eighth echo for the arpeggio, lead and pings: the sense of space.
    this.echo = c.createDelay(2);
    this.echo.delayTime.value = STEP * 3;
    const tone = c.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 2200;
    const feedback = c.createGain();
    feedback.gain.value = 0.36;
    const wet = c.createGain();
    wet.gain.value = 0.32;
    this.echo.connect(tone);
    tone.connect(feedback);
    feedback.connect(this.echo);
    tone.connect(wet);
    wet.connect(this.music);
    this.applyLevels(true);
    return true;
  }

  setMode(mode) {
    if (!MODES.includes(mode) || mode === this.mode) return;
    if (mode === 'on') this.padFresh = true;
    this.mode = mode;
    this.applyLevels(false);
    this.changed();
  }

  applyLevels(now) {
    if (!this.ctx) return;
    const m = this.mode === 'on' ? MUSIC_GAIN : 0;
    const e = this.mode === 'off' ? 0 : FX_GAIN;
    if (now) {
      this.music.gain.value = m;
      this.fx.gain.value = e;
      return;
    }
    const t = this.ctx.currentTime;
    this.music.gain.setTargetAtTime(m, t, 0.15);
    this.fx.gain.setTargetAtTime(e, t, 0.03);
  }

  changed() {
    if (this.onChange) try { this.onChange(); } catch { /* UI only */ }
  }

  // Turn the music down for a while (the end-of-game fanfare).
  duck(seconds) {
    const p = this.duckGain.gain;
    const t = this.ctx.currentTime;
    if (p.cancelAndHoldAtTime) p.cancelAndHoldAtTime(t);
    else p.cancelScheduledValues(t);
    p.setTargetAtTime(0.22, t, 0.12);
    p.setTargetAtTime(1, t + seconds, 0.9);
  }

  destroy() {
    if (this.timer) (this.w && this.w.clearInterval ? this.w.clearInterval(this.timer) : clearInterval(this.timer));
    this.timer = null;
    if (this.ctx && this.ctx.close) try { this.ctx.close(); } catch { /* ignore */ }
    this.ctx = null;
  }

  // ---------- music ----------

  // Lookahead scheduler: runs every 50 ms and books the notes due in the next 0.3 s.
  schedule() {
    const c = this.ctx;
    if (!c || c.state !== 'running') return;
    const now = c.currentTime;
    // After the tab slept, carry on from now instead of firing a backlog of notes.
    if (this.nextTime < now - 0.2) {
      this.nextTime = now + 0.06;
      this.padFresh = true;
    }
    // Background tabs only get a timer tick about once a second: look further ahead there.
    const hidden = !!(this.w && this.w.document && this.w.document.hidden);
    const ahead = now + (hidden ? 1.2 : 0.3);
    while (this.nextTime < ahead) {
      if (this.mode === 'on') {
        try { this.playStep(this.step, this.nextTime); } catch (e) { if (this.onError) this.onError(e); }
      } else {
        this.padFresh = true;
      }
      this.step = (this.step + 1) % LOOP_STEPS;
      this.stepsScheduled++;
      this.nextTime += STEP;
    }
  }

  playStep(step, t) {
    const si = Math.floor(step / SECTION_STEPS);
    const sec = SECTIONS[si];
    const local = step % SECTION_STEPS;
    const bar = Math.floor(local / BAR);
    const pos = local % BAR;
    const name = sec.prog[bar];
    const ch = CH[name];

    if (pos === 0) {
      if (bar === 0 || name !== sec.prog[bar - 1] || this.padFresh) {
        let bars = 1;
        while (bar + bars < SECTION_BARS && sec.prog[bar + bars] === name) bars++;
        this.pad(ch.pad, t, bars * BAR * STEP);
        this.padFresh = false;
      }
      if (local === 0 && si > 0) this.whoosh(t, 2 * BAR * STEP);
    }

    const a = sec.arp[pos];
    if (a >= 0) {
      const notes = ARP_NOTES[name];
      const vel = pos % 8 === 0 ? 1 : pos % 2 === 0 ? 0.75 : 0.55;
      this.crystal(hz(notes[a % notes.length]), t, 0.11 * vel, a % 2 ? 0.35 : -0.35);
    }

    if (sec.bass === 'swell') {
      if (pos === 0) this.bass(hz(ch.bass), t, BAR * STEP, 0.065, true);
    } else if (PULSE[pos]) {
      this.bass(hz(ch.bass), t, 2 * STEP, 0.11 * PULSE[pos], false);
    }

    if (sec.drums >= 1) {
      if (pos === 0) this.kick(t, 0.32);
      if (pos === 10) this.kick(t, 0.18);
      if (pos === 4 || pos === 12) this.hat(t, 0.06);
    }
    if (sec.drums >= 2) {
      if (pos === 8) this.snap(t, 0.09);
      if (pos % 4 === 2) this.hat(t, 0.035);
    }
    if (sec.ping && pos === 8 && bar % 2 === 1) this.ping(hz(81), t);

    if (sec.lead) {
      const n = sec.lead.get(local);
      if (n) this.leadNote(hz(n[0]), t, n[1] * STEP);
    }
  }

  // Warm detuned saws through a slowly breathing filter.
  pad(notes, t, dur) {
    const c = this.ctx;
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.Q.value = 0.7;
    f.frequency.setValueAtTime(500, t);
    f.frequency.linearRampToValueAtTime(1300, t + dur * 0.5);
    f.frequency.linearRampToValueAtTime(600, t + dur);
    const g = c.createGain();
    const attack = Math.min(1.4, dur * 0.3);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.028, t + attack);
    g.gain.setValueAtTime(0.028, t + dur - 0.2);
    g.gain.linearRampToValueAtTime(0.0001, t + dur + 1.2);
    f.connect(g);
    g.connect(this.music);
    for (const n of notes) {
      for (const cents of [-7, 7]) {
        const o = c.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = hz(n);
        o.detune.value = cents;
        o.connect(f);
        o.start(t);
        o.stop(t + dur + 1.3);
      }
    }
  }

  // A glassy two-operator FM bell for the arpeggio.
  crystal(freq, t, vol, pan) {
    const c = this.ctx;
    const car = c.createOscillator();
    const mod = c.createOscillator();
    const index = c.createGain();
    const g = c.createGain();
    car.type = 'sine';
    car.frequency.value = freq;
    mod.type = 'sine';
    mod.frequency.value = freq * 2;
    index.gain.setValueAtTime(freq * 1.2, t);
    index.gain.exponentialRampToValueAtTime(freq * 0.05, t + 0.5);
    mod.connect(index);
    index.connect(car.frequency);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0004, t + 1.1);
    car.connect(g);
    const out = this.panned(g, pan);
    out.connect(this.music);
    out.connect(this.echo);
    for (const o of [car, mod]) { o.start(t); o.stop(t + 1.15); }
  }

  panned(node, pan) {
    if (!this.ctx.createStereoPanner) return node;
    const p = this.ctx.createStereoPanner();
    p.pan.value = pan;
    node.connect(p);
    return p;
  }

  bass(freq, t, dur, vol, swell) {
    const c = this.ctx;
    const tri = c.createOscillator();
    const sub = c.createOscillator();
    const subGain = c.createGain();
    const f = c.createBiquadFilter();
    const g = c.createGain();
    tri.type = 'triangle';
    tri.frequency.value = freq;
    sub.type = 'sine';
    sub.frequency.value = freq / 2;
    subGain.gain.value = 0.7;
    f.type = 'lowpass';
    f.frequency.value = swell ? 420 : 600;
    g.gain.setValueAtTime(0.0001, t);
    if (swell) {
      g.gain.linearRampToValueAtTime(vol, t + dur * 0.35);
      g.gain.setValueAtTime(vol, t + dur * 0.7);
      g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.3);
    } else {
      g.gain.linearRampToValueAtTime(vol, t + 0.012);
      g.gain.exponentialRampToValueAtTime(vol * 0.55, t + 0.15);
      g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    }
    tri.connect(f);
    sub.connect(subGain);
    subGain.connect(f);
    f.connect(g);
    g.connect(this.music);
    const end = t + dur + (swell ? 0.35 : 0.05);
    for (const o of [tri, sub]) { o.start(t); o.stop(end); }
  }

  // A soft lead with a little scoop into each note and a slow vibrato.
  leadNote(freq, t, dur) {
    const c = this.ctx;
    const o = c.createOscillator();
    const o2 = c.createOscillator();
    const o2Gain = c.createGain();
    const vib = c.createOscillator();
    const vibAmt = c.createGain();
    const f = c.createBiquadFilter();
    const g = c.createGain();
    o.type = 'sine';
    o2.type = 'triangle';
    o2.detune.value = 4;
    for (const x of [o, o2]) {
      x.frequency.setValueAtTime(freq * 0.985, t);
      x.frequency.exponentialRampToValueAtTime(freq, t + 0.06);
    }
    o2Gain.gain.value = 0.35;
    vib.type = 'sine';
    vib.frequency.value = 4.8;
    vibAmt.gain.setValueAtTime(0, t);
    vibAmt.gain.setValueAtTime(0, t + Math.min(0.25, dur * 0.5));
    vibAmt.gain.linearRampToValueAtTime(Math.min(10, dur * 12), t + Math.min(0.7, dur));
    vib.connect(vibAmt);
    vibAmt.connect(o.detune);
    vibAmt.connect(o2.detune);
    f.type = 'lowpass';
    f.frequency.value = 2500;
    const hold = Math.max(0.1, dur - 0.05);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.075, t + 0.08);
    g.gain.linearRampToValueAtTime(0.06, t + hold);
    g.gain.linearRampToValueAtTime(0.0001, t + hold + 0.3);
    o.connect(f);
    o2.connect(o2Gain);
    o2Gain.connect(f);
    f.connect(g);
    g.connect(this.music);
    g.connect(this.echo);
    for (const x of [o, o2, vib]) { x.start(t); x.stop(t + hold + 0.35); }
  }

  kick(t, vol) {
    const c = this.ctx;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(120, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.18);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    o.connect(g);
    g.connect(this.music);
    o.start(t);
    o.stop(t + 0.4);
    this.noise(this.music, t, 0.012, 'lowpass', 1500, vol * 0.25);
  }

  hat(t, vol) { this.noise(this.music, t, 0.04, 'highpass', 7000, vol); }

  snap(t, vol) {
    this.noise(this.music, t, 0.12, 'bandpass', 1800, vol, { q: 0.8 });
    this.tone(t, 220, 0.08, vol * 0.6, { type: 'triangle', to: 180, bus: this.music });
  }

  // A sonar ping into the echo.
  ping(freq, t) {
    const c = this.ctx;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = 'sine';
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.07, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0003, t + 1.6);
    o.connect(g);
    g.connect(this.music);
    g.connect(this.echo);
    o.start(t);
    o.stop(t + 1.65);
  }

  // Solar wind: filtered noise that swells and passes at the start of a section.
  whoosh(t, dur) {
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuffer();
    src.loop = true;
    const f = c.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 1.2;
    f.frequency.setValueAtTime(250, t);
    f.frequency.exponentialRampToValueAtTime(1800, t + dur * 0.5);
    f.frequency.exponentialRampToValueAtTime(300, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.035, t + dur * 0.45);
    g.gain.linearRampToValueAtTime(0.0001, t + dur);
    src.connect(f);
    f.connect(g);
    g.connect(this.music);
    src.start(t);
    src.stop(t + dur + 0.05);
  }

  noiseBuffer() {
    if (!this.noiseBuf) {
      const c = this.ctx;
      const n = Math.floor(c.sampleRate);
      this.noiseBuf = c.createBuffer(1, n, c.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    }
    return this.noiseBuf;
  }

  // Filtered noise burst. o: { q, to (filter sweep target), attack }.
  noise(bus, t, dur, type, freq, vol, o = {}) {
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuffer();
    const loop = dur > 0.75;
    src.loop = loop;
    const f = c.createBiquadFilter();
    f.type = type;
    f.Q.value = o.q || 1;
    f.frequency.setValueAtTime(freq, t);
    if (o.to) f.frequency.exponentialRampToValueAtTime(o.to, t + dur);
    const g = c.createGain();
    if (o.attack) {
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(vol, t + o.attack);
    } else {
      g.gain.setValueAtTime(vol, t);
    }
    g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    src.connect(f);
    f.connect(g);
    g.connect(bus);
    src.start(t, loop ? 0 : Math.random() * 0.2);
    src.stop(t + dur + 0.02);
  }

  // ---------- effects ----------

  // A pitched tone. o: { type, to (pitch glide target), attack, lp (lowpass Hz), bus }.
  tone(t, freq, dur, vol, o = {}) {
    const c = this.ctx;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(freq, t);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + dur);
    const attack = o.attack || 0.005;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0005, t + Math.max(attack + 0.01, dur));
    let out = osc;
    if (o.lp) {
      const f = c.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = o.lp;
      osc.connect(f);
      out = f;
    }
    out.connect(g);
    g.connect(o.bus || this.fx);
    osc.start(t);
    osc.stop(t + Math.max(attack + 0.01, dur) + 0.05);
  }

  // A soft bell; upper partials are left out where they would get shrill.
  bell(t, freq, vol, dur = 0.9) {
    this.tone(t, freq, dur, vol);
    if (freq * 2 < 4500) this.tone(t, freq * 2.005, dur * 0.55, vol * 0.3);
    if (freq * 3 < 4500) this.tone(t, freq * 3.01, dur * 0.3, vol * 0.1);
  }

  // A brassy swell for the fanfare.
  brass(t, freq, dur, vol) {
    const c = this.ctx;
    const f = c.createBiquadFilter();
    const g = c.createGain();
    f.type = 'lowpass';
    f.Q.value = 1;
    f.frequency.setValueAtTime(300, t);
    f.frequency.exponentialRampToValueAtTime(2200, t + 0.07);
    f.frequency.exponentialRampToValueAtTime(1000, t + Math.max(0.2, dur * 0.6));
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.04);
    g.gain.setValueAtTime(vol * 0.8, t + Math.max(0.06, dur - 0.1));
    g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.3);
    f.connect(g);
    g.connect(this.fx);
    for (const cents of [-6, 6]) {
      const o = c.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = freq;
      o.detune.value = cents;
      o.connect(f);
      o.start(t);
      o.stop(t + dur + 0.35);
    }
  }

  fxNoise(t, dur, type, freq, vol, o) { this.noise(this.fx, t, dur, type, freq, vol, o); }

  play(name, arg) {
    if (!this.running() || this.mode === 'off') return;
    const fx = EFFECTS[name];
    if (!fx) return;
    const a = arg || {};
    const t = this.ctx.currentTime + 0.02 + Math.max(0, Number(a.delay) || 0);
    try { fx(this, t, a); } catch (e) { if (this.onError) this.onError(e); }
  }
}

// Each effect gets the sound, its start time and its argument object.
const EFFECTS = {
  // Dice rattling in a cup, landing, then a note for the total.
  roll(s, t, a) {
    const hits = [0, 0.05, 0.11, 0.16, 0.23, 0.29, 0.36];
    hits.forEach((d, i) => {
      const k = 1 - (i / hits.length) * 0.5;
      const at = t + d + Math.random() * 0.015;
      s.fxNoise(at, 0.03, 'bandpass', 2600 + (i % 3) * 500, 0.15 * k, { q: 2 });
      s.tone(at, 900 + (i % 2) * 250, 0.03, 0.05 * k, { type: 'triangle' });
    });
    s.tone(t + 0.46, 520, 0.07, 0.15, { type: 'triangle', to: 300 });
    s.tone(t + 0.51, 470, 0.07, 0.11, { type: 'triangle', to: 280 });
    s.fxNoise(t + 0.46, 0.05, 'lowpass', 1600, 0.12);
    const sum = Number(a.sum);
    if (sum >= 2 && sum <= 12 && sum !== 7) s.bell(t + 0.62, hz(ROLL_NOTES[sum - 2]), 0.08, 0.8);
  },
  // Resources paid out: a rising chime, longer and brighter for bigger payouts.
  production(s, t, a) {
    const cards = Math.max(0, Number(a.cards) || 0);
    if (!cards) {
      s.tone(t, hz(69), 0.18, 0.045, { type: 'triangle' });
      s.tone(t + 0.12, hz(65), 0.25, 0.04, { type: 'triangle' });
      return;
    }
    const scale = [69, 74, 78, 81, 86, 90];
    const n = Math.min(scale.length, 1 + cards);
    const bright = Math.min(1, cards / 6);
    for (let i = 0; i < n; i++) {
      const f = hz(scale[i]);
      s.tone(t + i * 0.07, f, 0.5, 0.08);
      s.tone(t + i * 0.07, f * 2, 0.25, 0.015 + 0.035 * bright);
    }
  },
  // A roll of 7: a low two-tone warble and a growl, kept well below shrill.
  raid(s, t) {
    const c = s.ctx;
    const o = c.createOscillator();
    const lfo = c.createOscillator();
    const depth = c.createGain();
    const f = c.createBiquadFilter();
    const g = c.createGain();
    o.type = 'triangle';
    o.frequency.value = 520;
    lfo.type = 'sine';
    lfo.frequency.value = 2.4;
    depth.gain.value = 110;
    lfo.connect(depth);
    depth.connect(o.frequency);
    f.type = 'lowpass';
    f.frequency.value = 1800;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.1, t + 0.12);
    g.gain.setValueAtTime(0.1, t + 1.1);
    g.gain.exponentialRampToValueAtTime(0.0005, t + 1.5);
    o.connect(f);
    f.connect(g);
    g.connect(s.fx);
    for (const x of [o, lfo]) { x.start(t); x.stop(t + 1.55); }
    s.tone(t, 110, 1.3, 0.12, { type: 'sawtooth', to: 70, attack: 0.08, lp: 380 });
    s.fxNoise(t, 1.0, 'lowpass', 400, 0.07, { attack: 0.2 });
  },
  // An energy link snapping into place.
  conduit(s, t) {
    s.tone(t, 260, 0.13, 0.14, { to: 980 });
    s.tone(t, 520, 0.1, 0.03, { type: 'triangle', to: 1960 });
    s.fxNoise(t + 0.1, 0.05, 'bandpass', 3200, 0.065, { q: 3 });
    s.tone(t + 0.12, hz(81), 0.18, 0.06);
  },
  // A module docking: a clunk, an airlock hiss and a two-note all-clear.
  outpost(s, t) {
    s.tone(t, 180, 0.2, 0.3, { type: 'triangle', to: 80 });
    s.fxNoise(t, 0.08, 'lowpass', 900, 0.15);
    s.fxNoise(t + 0.05, 0.3, 'highpass', 4500, 0.03, { attack: 0.03 });
    s.bell(t + 0.12, hz(74), 0.07, 0.6);
    s.bell(t + 0.22, hz(81), 0.06, 0.7);
  },
  // A bigger dock and a rising major triad.
  colony(s, t) {
    s.tone(t, 150, 0.28, 0.34, { type: 'triangle', to: 60 });
    s.fxNoise(t, 0.12, 'lowpass', 700, 0.17);
    s.fxNoise(t + 0.06, 0.4, 'highpass', 4000, 0.035, { attack: 0.05 });
    [74, 78, 81].forEach((n, i) => s.bell(t + 0.12 + i * 0.09, hz(n), 0.07, 0.7));
    s.bell(t + 0.4, hz(86), 0.055, 1.2);
  },
  // Credits changing hands with the bank.
  bank(s, t) {
    s.tone(t, hz(79), 0.09, 0.1, { type: 'triangle' });
    s.tone(t + 0.07, hz(86), 0.14, 0.09, { type: 'triangle' });
    s.fxNoise(t, 0.03, 'highpass', 5000, 0.03);
  },
  // A comms ping (with its own fading repeats) when someone offers a deal.
  offer(s, t) {
    [1, 0.4, 0.16].forEach((k, i) => {
      s.tone(t + i * 0.28, hz(76), 0.35, 0.1 * k);
      s.tone(t + i * 0.28 + 0.1, hz(81), 0.45, 0.09 * k);
    });
  },
  // Deal done: an A major chord resolving up to D major.
  accept(s, t) {
    [69, 73, 76].forEach((n) => s.bell(t, hz(n), 0.05, 0.5));
    [74, 78, 81].forEach((n) => s.bell(t + 0.13, hz(n), 0.05, 0.9));
  },
  // Offer declined or withdrawn: a soft falling pair.
  decline(s, t) {
    s.tone(t, 440, 0.16, 0.11, { type: 'triangle', to: 330 });
    s.tone(t + 0.1, 330, 0.2, 0.07, { type: 'triangle', to: 262 });
  },
  turn(s, t) {
    s.bell(t, hz(69), 0.085, 0.8);
    s.bell(t + 0.14, hz(74), 0.075, 1.0);
  },
  // Raiders moving in: a passing rumble and a falling half step.
  raiders(s, t) {
    s.fxNoise(t, 0.7, 'bandpass', 300, 0.13, { to: 1400, q: 1.5, attack: 0.15 });
    s.tone(t, 98, 0.55, 0.18, { to: 55, attack: 0.05 });
    s.tone(t + 0.25, hz(62), 0.5, 0.035, { type: 'triangle', to: hz(61) });
  },
  // A quick swipe.
  steal(s, t) {
    s.fxNoise(t, 0.2, 'bandpass', 3500, 0.18, { to: 700, q: 2 });
    s.tone(t + 0.06, 880, 0.16, 0.11, { type: 'triangle', to: 440 });
  },
  // Cards dumped overboard.
  discard(s, t) {
    [0, 0.07, 0.14].forEach((d, i) => s.fxNoise(t + d, 0.06, 'bandpass', 1900 - i * 300, 0.14, { q: 1.5 }));
    s.tone(t + 0.05, 330, 0.24, 0.09, { type: 'triangle', to: 220 });
  },
  // Longest network changes hands: a surge, then a bright chord.
  longest(s, t) {
    s.tone(t, 220, 0.32, 0.055, { to: 880, attack: 0.05 });
    [74, 78, 81].forEach((n) => s.bell(t + 0.3, hz(n), 0.045, 1.0));
    s.bell(t + 0.42, hz(86), 0.055, 1.2);
  },
  // The winner: music dips, a short brass call and a held D major chord.
  gameover(s, t) {
    s.duck(7);
    [62, 66, 69].forEach((n, i) => s.brass(t + i * 0.16, hz(n), 0.14, 0.11));
    [50, 57, 62, 66, 69].forEach((n) => s.brass(t + 0.55, hz(n), 2.4, 0.045));
    s.tone(t + 0.55, 110, 0.7, 0.28, { to: 70 });
    s.fxNoise(t + 0.55, 0.3, 'lowpass', 300, 0.1);
    s.bell(t + 0.55, hz(86), 0.06, 2.0);
  },
  join(s, t) {
    s.tone(t, hz(74), 0.12, 0.075);
    s.tone(t + 0.09, hz(81), 0.2, 0.075);
  },
  rejoin(s, t) { s.tone(t, hz(81), 0.14, 0.07); },
  // Lift-off: a rising whoosh into a D minor chord.
  start(s, t) {
    s.fxNoise(t, 1.0, 'bandpass', 250, 0.065, { to: 3000, q: 1.2, attack: 0.5 });
    s.tone(t, 110, 0.9, 0.055, { type: 'triangle', to: 440, attack: 0.4 });
    [62, 65, 69, 74].forEach((n, i) => s.bell(t + 0.9 + i * 0.06, hz(n), 0.055, 1.2));
  },
};

export const EFFECT_NAMES = Object.keys(EFFECTS);

// opts.window: the page's window (defaults to the global one, if any).
export function createSound(opts = {}) {
  const w = 'window' in opts ? opts.window : (typeof window !== 'undefined' ? window : null);
  return new Sound(w);
}
