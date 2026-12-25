import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { sanitizePrefs } from '../src/app/config.ts';

function moduleAt(path, globals) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  vm.runInNewContext(code, { exports, ...globals });
  return exports;
}

test('corner mode preference sanitizes rounded and square values safely', () => {
  assert.equal(sanitizePrefs(null, []).prefs.corners, 'rounded');
  assert.equal(sanitizePrefs({ corners: 'square' }, []).prefs.corners, 'square');
  assert.equal(sanitizePrefs({ corners: 'rounded' }, []).prefs.corners, 'rounded');
  assert.equal(sanitizePrefs({ corners: 'invalid-value' }, []).prefs.corners, 'rounded');
});

test('expanded mascot activities and emotes render finite geometry with reduced-motion stability', () => {
  let reduced = false;
  const { BotEngine } = moduleAt('../src/modules/avatar/avatar.ts', { matchMedia: () => ({ matches: reduced }) });
  const engine = new BotEngine();
  const calls = [];
  const context = new Proxy(
    { createLinearGradient: () => ({ addColorStop() {} }) },
    {
      get(target, key) {
        return key in target
          ? target[key]
          : (...args) => {
              for (const v of args) if (typeof v === 'number') assert.ok(Number.isFinite(v));
              calls.push([key, ...args]);
            };
      }
    }
  );

  for (const activity of ['idle', 'listening', 'thinking', 'sleeping', 'scanning', 'focused']) {
    engine.setActivity(activity);
    engine.update(0.1);
    engine.draw(context, 160, 160);
  }
  for (const emote of ['dizzy', 'annoyed', 'shy', 'proud', 'idea', 'glitch', 'love', 'curious', 'celebrate']) {
    engine.triggerEmote(emote);
    engine.draw(context, 160, 160);
  }

  reduced = true;
  for (const activity of ['sleeping', 'scanning', 'focused']) {
    engine.update(5);
    engine.setActivity(activity);
    calls.length = 0;
    engine.draw(context, 160, 160);
    const before = JSON.stringify(calls);
    engine.update(1);
    calls.length = 0;
    engine.draw(context, 160, 160);
    assert.equal(JSON.stringify(calls), before);
  }
});

test('synthesized sound engine emits tones for every new character state cue', () => {
  let tones = 0;
  let now = 1000;
  const param = { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} };
  class Context {
    state = 'running';
    currentTime = 0;
    destination = {};
    async resume() {}
    createOscillator() {
      tones++;
      return { frequency: param, connect() {}, start() {}, stop() {}, disconnect() {} };
    }
    createGain() {
      return { gain: param, connect() {}, disconnect() {} };
    }
  }
  const { Sound } = moduleAt('../src/modules/avatar/sound.ts', {
    AudioContext: Context,
    performance: { now: () => now },
    window: { addEventListener() {} }
  });

  for (const cue of ['sleep', 'wake', 'scan', 'focus', 'dizzy', 'annoyed', 'shy', 'proud', 'idea', 'glitch']) {
    const before = tones;
    now += 100;
    Sound.play(cue);
    assert.ok(tones > before, `Expected tones for cue "${cue}"`);
  }
});
