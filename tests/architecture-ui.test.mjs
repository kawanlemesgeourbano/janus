import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { sanitizePrefs } from '../src/app/config.ts';
import { parseModulePlugin } from '../src/models/plugin-model.mjs';
import { computeRadialFrame } from '../src/modules/radial/radial.ts';

function moduleAt(path, globals) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  vm.runInNewContext(code, { exports, ...globals });
  return exports;
}

test('corner mode and sector preferences sanitize valid and invalid values safely', () => {
  assert.equal(sanitizePrefs(null, []).prefs.corners, 'rounded');
  assert.equal(sanitizePrefs({ corners: 'square' }, []).prefs.corners, 'square');
  assert.equal(sanitizePrefs({ corners: 'rounded' }, []).prefs.corners, 'rounded');
  assert.equal(sanitizePrefs({ corners: 'invalid-value' }, []).prefs.corners, 'rounded');

  assert.equal(sanitizePrefs(null, []).prefs.sector, '');
  for (const sector of ['producao', 'controle-qualidade', 'atendimento-externo', 'gerencia']) {
    assert.equal(sanitizePrefs({ sector }, []).prefs.sector, sector);
  }
  assert.equal(sanitizePrefs({ sector: 'setor-invalido' }, []).prefs.sector, '');
});

test('modular plugin validator accepts safe theme and panel manifests and rejects unsafe permissions', () => {
  const theme = parseModulePlugin({
    schema: 1,
    id: 'tema-oceano',
    kind: 'interface.theme',
    name: 'Tema Oceano',
    description: 'Paleta fria para análise.',
    permissions: ['interface.theme'],
    sectors: ['producao', 'gerencia'],
    tokens: { accent: '#2b5f7e', surfaceCard: '#f4f8fa' }
  });
  assert.equal(theme.id, 'tema-oceano');

  const panel = parseModulePlugin({
    schema: 1,
    id: 'checklist-cq',
    kind: 'workspace.panel',
    name: 'Checklist CQ',
    description: 'Frases rápidas para Controle de Qualidade.',
    permissions: ['workspace.panel'],
    sectors: ['controle-qualidade'],
    tabLabel: 'Checklist',
    items: [{ title: 'Conferência', text: 'Verificar numeração e testada frontal.', action: 'copy' }]
  });
  assert.equal(panel.items.length, 1);

  assert.throws(() =>
    parseModulePlugin({
      schema: 1,
      id: 'evil-mod',
      kind: 'interface.theme',
      name: 'Evil',
      description: 'Bad perms',
      permissions: ['system.exec'],
      tokens: { accent: '#112233' }
    })
  );
  assert.throws(() =>
    parseModulePlugin({
      schema: 1,
      id: 'menu-circular',
      kind: 'interface.theme',
      name: 'Reserved ID',
      description: 'Should fail',
      permissions: ['interface.theme'],
      tokens: { accent: '#112233' }
    })
  );
});

test('rebuilt radial frame builder computes valid polygons and petals across all modes', () => {
  for (const mode of ['compact', 'home', 'workspace', 'picker']) {
    const count = mode === 'home' ? 5 : mode === 'picker' ? 4 : 0;
    const frame = computeRadialFrame(mode, false, count);
    assert.ok(frame.geometry.width > 0 && frame.geometry.height > 0);
    assert.equal(frame.petals.length, count);
    assert.equal(frame.polygons.length, 1 + count);
  }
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
