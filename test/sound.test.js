// Sound code against a strict fake Web Audio API. Node has no AudioContext, so
// this catches typos and bad automation in code that otherwise only runs in a
// browser: unknown properties, invalid enum values, exponential ramps to zero,
// sources that never stop, nodes left unconnected and notes booked in the past.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSound, EFFECT_NAMES, LOOP_SECONDS, MODES, MODE_LABELS } from '../js/sound.js';

function fakeAudio() {
  const log = { nodes: [], late: [], errors: [] };
  const fin = (v, what) => { if (!Number.isFinite(v)) throw new TypeError(`${what}: non-finite ${v}`); };
  let current = null; // the context being built

  class Param {
    constructor(ctx, name, value) {
      this.ctx = ctx; this.name = name; this._v = value; this.events = [];
      Object.seal(this);
    }
    get value() { return this._v; }
    set value(v) { fin(v, `${this.name}.value`); this._v = v; }
    at(t, v, kind) {
      fin(t, `${this.name} time`); fin(v, `${this.name} ${kind}`);
      if (t < 0) throw new RangeError(`${this.name}: negative time`);
      const last = this.events[this.events.length - 1];
      if (last && t < last.t - 1e-9) log.errors.push(`${this.name}: ${kind} at ${t} before ${last.kind} at ${last.t}`);
      this.events.push({ t, v, kind });
      return this;
    }
    setValueAtTime(v, t) { return this.at(t, v, 'set'); }
    linearRampToValueAtTime(v, t) { return this.at(t, v, 'linear'); }
    exponentialRampToValueAtTime(v, t) {
      if (!(Math.abs(v) > 0)) throw new RangeError(`${this.name}: exponential ramp to ${v}`);
      return this.at(t, v, 'exp');
    }
    setTargetAtTime(v, t, k) { if (!(k > 0)) throw new RangeError(`${this.name}: time constant ${k}`); return this.at(t, v, 'target'); }
    cancelScheduledValues(t) { fin(t, 'cancel'); this.events = this.events.filter((e) => e.t < t); return this; }
    target() { return this.events.length ? this.events[this.events.length - 1].v : this._v; }
  }

  class Node {
    constructor(ctx, kind) { this.ctx = ctx; this.kind = kind; this.outputs = []; this.inputs = 0; log.nodes.push(this); }
    connect(dest) {
      const node = dest instanceof Param ? dest : dest;
      if (!(dest instanceof Node) && !(dest instanceof Param)) throw new TypeError(`${this.kind}.connect: bad target`);
      if (dest.ctx !== this.ctx) throw new Error('connect across contexts');
      this.outputs.push(node);
      if (dest instanceof Node) dest.inputs++;
      return dest;
    }
    disconnect() { this.outputs = []; }
  }
  const enumProp = (obj, name, allowed, initial) => {
    let v = initial;
    Object.defineProperty(obj, name, {
      get: () => v,
      set: (x) => { if (!allowed.includes(x)) throw new TypeError(`${obj.kind}.${name}: invalid "${x}"`); v = x; },
    });
  };
  class Source extends Node {
    constructor(ctx, kind) { super(ctx, kind); this.started = null; this.stopped = null; }
    start(t = 0) {
      fin(t, `${this.kind}.start`);
      if (this.started !== null) throw new Error(`${this.kind} started twice`);
      if (t < this.ctx.currentTime - 1e-9) log.late.push(t);
      this.started = t;
    }
    stop(t = 0) {
      fin(t, `${this.kind}.stop`);
      if (this.started === null) throw new Error(`${this.kind} stopped before start`);
      if (t < this.started) throw new RangeError(`${this.kind} stops before it starts`);
      this.stopped = t;
    }
  }
  class Osc extends Source {
    constructor(ctx) {
      super(ctx, 'oscillator');
      enumProp(this, 'type', ['sine', 'square', 'sawtooth', 'triangle'], 'sine');
      this.frequency = new Param(ctx, 'frequency', 440);
      this.detune = new Param(ctx, 'detune', 0);
      Object.seal(this);
    }
  }
  class BufSrc extends Source {
    constructor(ctx) {
      super(ctx, 'bufferSource');
      this.buffer = null; this.loop = false;
      this.playbackRate = new Param(ctx, 'playbackRate', 1);
      Object.seal(this);
    }
    start(t = 0, offset = 0) {
      if (!this.buffer) throw new Error('buffer source without a buffer');
      fin(offset, 'offset');
      super.start(t);
    }
  }
  class Gain extends Node { constructor(ctx) { super(ctx, 'gain'); this.gain = new Param(ctx, 'gain', 1); Object.seal(this); } }
  class Filter extends Node {
    constructor(ctx) {
      super(ctx, 'biquad');
      enumProp(this, 'type', ['lowpass', 'highpass', 'bandpass', 'lowshelf', 'highshelf', 'peaking', 'notch', 'allpass'], 'lowpass');
      this.frequency = new Param(ctx, 'filter.frequency', 350);
      this.Q = new Param(ctx, 'Q', 1);
      this.gain = new Param(ctx, 'filter.gain', 0);
      this.detune = new Param(ctx, 'filter.detune', 0);
      Object.seal(this);
    }
  }
  class Delay extends Node {
    constructor(ctx, max = 1) { super(ctx, 'delay'); this.max = max; this.delayTime = new Param(ctx, 'delayTime', 0); Object.seal(this); }
  }
  class Comp extends Node {
    constructor(ctx) {
      super(ctx, 'compressor');
      for (const [k, v] of [['threshold', -24], ['knee', 30], ['ratio', 12], ['attack', 0.003], ['release', 0.25]]) this[k] = new Param(ctx, k, v);
      Object.seal(this);
    }
  }
  class Panner extends Node { constructor(ctx) { super(ctx, 'panner'); this.pan = new Param(ctx, 'pan', 0); Object.seal(this); } }
  class Dest extends Node { constructor(ctx) { super(ctx, 'destination'); Object.seal(this); } }

  class FakeAudioContext {
    constructor() {
      current = this;
      this.currentTime = 0;
      this.sampleRate = 48000;
      this.state = 'suspended';
      this.onstatechange = null;
      this.destination = new Dest(this);
      Object.seal(this);
    }
    resume() { this.state = 'running'; if (this.onstatechange) this.onstatechange(); return Promise.resolve(); }
    close() { this.state = 'closed'; return Promise.resolve(); }
    createOscillator() { return new Osc(this); }
    createGain() { return new Gain(this); }
    createBiquadFilter() { return new Filter(this); }
    createDelay(max) { return new Delay(this, max); }
    createDynamicsCompressor() { return new Comp(this); }
    createStereoPanner() { return new Panner(this); }
    createBufferSource() { return new BufSrc(this); }
    createBuffer(channels, length, rate) {
      if (!(channels >= 1 && length >= 1 && rate > 0)) throw new RangeError('bad buffer');
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return { numberOfChannels: channels, length, sampleRate: rate, getChannelData: (i) => data[i] };
    }
  }
  const win = { AudioContext: FakeAudioContext, setInterval: () => 1, clearInterval: () => {}, document: { hidden: false } };
  return { win, log, ctx: () => current };
}

// Every source stopped, every node connected, every delay within its maximum.
function checkGraph(log, from = 0) {
  const nodes = log.nodes.slice(from);
  for (const n of nodes) {
    if ('started' in n) {
      assert.notEqual(n.started, null, `${n.kind} created but never started`);
      assert.notEqual(n.stopped, null, `${n.kind} never stopped`);
      assert.ok(n.stopped - n.started < 30, `${n.kind} runs ${n.stopped - n.started}s`);
    }
    if (n.kind !== 'destination') assert.ok(n.outputs.length > 0, `${n.kind} not connected to anything`);
    if (n.kind === 'delay') assert.ok(n.delayTime.value <= n.max, 'delay longer than its maximum');
    if (['gain', 'biquad', 'panner', 'compressor', 'delay'].includes(n.kind)) assert.ok(n.inputs > 0, `${n.kind} has no input`);
  }
  return nodes;
}

const PITCH_CLASSES = new Set([2, 4, 5, 7, 9, 10, 0, 1, 3]); // D minor, plus C# (A chord) and Eb (Ebmaj7)

async function runningSound() {
  const fake = fakeAudio();
  const s = createSound({ window: fake.win });
  const errors = [];
  s.onError = (e) => errors.push(e);
  assert.ok(s.available());
  assert.equal(s.running(), false);
  s.unlock();
  await Promise.resolve();
  assert.ok(s.running(), 'context runs after unlock');
  return { s, fake, errors };
}

test('without Web Audio every call is a silent no-op', () => {
  for (const win of [null, {}, { document: {} }]) {
    const s = createSound({ window: win });
    assert.equal(s.available(), false);
    s.unlock();
    s.schedule();
    for (const name of EFFECT_NAMES) s.play(name, { sum: 8, cards: 3, delay: 0.1 });
    s.setMode('effects');
    s.setMode('off');
    s.destroy();
    assert.equal(s.running(), false);
  }
  assert.deepEqual(MODES, ['on', 'effects', 'off']);
  for (const m of MODES) assert.ok(MODE_LABELS[m]);
});

test('a full loop of music schedules cleanly and stays in key', async () => {
  const { s, fake, errors } = await runningSound();
  const ctx = fake.ctx();
  const graphNodes = fake.log.nodes.length;
  assert.ok(LOOP_SECONDS >= 60, `loop is ${LOOP_SECONDS}s`);
  const ticks = Math.ceil((LOOP_SECONDS + 1) / 0.05);
  for (let i = 0; i <= ticks; i++) {
    ctx.currentTime = i * 0.05;
    s.schedule();
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(fake.log.errors, []);
  assert.deepEqual(fake.log.late, [], 'no notes booked in the past');
  const steps = Math.round(LOOP_SECONDS / (60 / 84 / 4));
  assert.ok(s.stepsScheduled >= steps, `scheduled ${s.stepsScheduled} of ${steps} steps`);
  const nodes = checkGraph(fake.log, graphNodes);
  // Pitched oscillators (within 20 cents of a note, 60 Hz and up) stay in the key.
  const out = [];
  for (const n of nodes.filter((x) => x.kind === 'oscillator')) {
    const f = n.frequency.target();
    if (f < 60) continue;
    const midi = 69 + 12 * Math.log2(f / 440);
    if (Math.abs(midi - Math.round(midi)) > 0.2) continue;
    const pc = ((Math.round(midi) % 12) + 12) % 12;
    if (!PITCH_CLASSES.has(pc)) out.push(f.toFixed(1));
  }
  assert.deepEqual(out, [], 'notes outside D minor');
  const perSecond = nodes.length / LOOP_SECONDS;
  assert.ok(perSecond < 200, `${perSecond.toFixed(0)} nodes per second`);
  // Each section plays: pads, arpeggio, lead and sonar pings all appear.
  const oscCount = nodes.filter((x) => x.kind === 'oscillator').length;
  assert.ok(oscCount > 500, `only ${oscCount} oscillators in a loop`);
  s.destroy();
});

test('after the tab sleeps the music picks up from now, without a backlog', async () => {
  const { s, fake, errors } = await runningSound();
  const ctx = fake.ctx();
  for (let i = 0; i < 40; i++) { ctx.currentTime = i * 0.05; s.schedule(); }
  const before = fake.log.nodes.length;
  ctx.currentTime += 45;
  s.schedule();
  const burst = fake.log.nodes.length - before;
  assert.ok(burst < 120, `${burst} nodes after waking`);
  assert.deepEqual(fake.log.late, []);
  assert.deepEqual(errors, []);
  fake.win.document.hidden = true; // background tab: books further ahead, still no backlog
  ctx.currentTime += 3;
  s.schedule();
  assert.deepEqual(fake.log.late, []);
  assert.ok(s.nextTime >= ctx.currentTime + 1.2 - 1e-9);
  s.destroy();
});

test('every effect plays without errors, and the modes gate music and effects', async () => {
  const { s, fake, errors } = await runningSound();
  const ctx = fake.ctx();
  ctx.currentTime = 5;
  const args = [{}, { sum: 2 }, { sum: 7 }, { sum: 12, delay: 0.3 }, { cards: 0 }, { cards: 1 }, { cards: 9, delay: 1 }];
  for (const name of EFFECT_NAMES) {
    for (const a of args) {
      const n0 = fake.log.nodes.length;
      s.play(name, a);
      assert.ok(fake.log.nodes.length > n0, `${name} made no sound`);
    }
  }
  s.play('gameover');
  s.play('gameover'); // twice in a row: the duck is re-planned, not stacked out of order
  assert.deepEqual(errors, []);
  assert.deepEqual(fake.log.errors, []);
  assert.deepEqual(fake.log.late, []);
  checkGraph(fake.log);
  for (const expected of ['roll', 'production', 'raid', 'conduit', 'outpost', 'colony', 'bank', 'offer', 'accept',
    'decline', 'turn', 'raiders', 'steal', 'discard', 'longest', 'gameover', 'join', 'start']) {
    assert.ok(EFFECT_NAMES.includes(expected), `missing effect ${expected}`);
  }

  // Effects only: effects play, the scheduler books no music.
  s.setMode('effects');
  let n0 = fake.log.nodes.length;
  for (let i = 0; i < 40; i++) { ctx.currentTime += 0.05; s.schedule(); }
  assert.equal(fake.log.nodes.length, n0, 'no music in effects-only mode');
  s.play('turn');
  assert.ok(fake.log.nodes.length > n0);
  // Off: nothing at all.
  s.setMode('off');
  n0 = fake.log.nodes.length;
  for (let i = 0; i < 40; i++) { ctx.currentTime += 0.05; s.schedule(); }
  for (const name of EFFECT_NAMES) s.play(name, { sum: 8 });
  assert.equal(fake.log.nodes.length, n0, 'silent when off');
  // Back on: music resumes, with a pad straight away on the next bar.
  s.setMode('on');
  for (let i = 0; i < 80; i++) { ctx.currentTime += 0.05; s.schedule(); }
  const fresh = fake.log.nodes.slice(n0);
  assert.ok(fresh.some((x) => x.kind === 'oscillator' && x.type === 'sawtooth'), 'pad restarts after unmuting');
  assert.deepEqual(errors, []);
  assert.deepEqual(fake.log.errors, []);
  s.destroy();
});
