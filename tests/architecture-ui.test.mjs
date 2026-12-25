import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { sanitizePrefs, SELF_SELECTABLE_SECTORS } from '../src/app/config.ts';
import { isSupabaseConfigured, translateAuthError } from '../src/services/supabase.ts';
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

test('corner mode, 3 self-selectable sectors, position slots, and anchors sanitize safely', () => {
  assert.deepEqual(
    SELF_SELECTABLE_SECTORS.map((s) => s.id),
    ['controle-qualidade', 'producao', 'atendimento-externo']
  );
  assert.equal(sanitizePrefs(null, []).prefs.corners, 'rounded');
  assert.equal(sanitizePrefs({ corners: 'square' }, []).prefs.corners, 'square');
  assert.equal(sanitizePrefs({ corners: 'rounded' }, []).prefs.corners, 'rounded');
  assert.equal(sanitizePrefs({ corners: 'invalid-value' }, []).prefs.corners, 'rounded');

  assert.equal(sanitizePrefs(null, []).prefs.sector, '');
  assert.equal(sanitizePrefs(null, []).prefs.sectorChosen, false);
  for (const sector of ['producao', 'controle-qualidade', 'atendimento-externo', 'gerencia']) {
    const hydrated = sanitizePrefs({ sector }, []).prefs;
    assert.equal(hydrated.sector, sector);
    assert.equal(hydrated.sectorChosen, true);
  }
  assert.equal(sanitizePrefs({ sector: 'setor-invalido' }, []).prefs.sector, '');
  assert.equal(sanitizePrefs({ sector: '', sectorChosen: true }, []).prefs.sectorChosen, true);
  assert.equal(sanitizePrefs(null, []).prefs.authMode, '');
  assert.equal(sanitizePrefs(null, []).prefs.onboardingCompleted, false);
  assert.equal(sanitizePrefs({ authMode: 'supabase', onboardingCompleted: true }, []).prefs.authMode, 'supabase');
  assert.equal(sanitizePrefs({ authMode: 'local', onboardingCompleted: true }, []).prefs.onboardingCompleted, true);
  assert.equal(sanitizePrefs({ authMode: 'invalid' }, []).prefs.authMode, '');
  assert.equal(sanitizePrefs(null, []).prefs.theme, 'light');
  assert.equal(sanitizePrefs({ theme: 'dark' }, []).prefs.theme, 'dark');
  assert.equal(sanitizePrefs({ theme: 'neon' }, []).prefs.theme, 'light');
  assert.equal(sanitizePrefs(null, []).prefs.fontPreset, 'jetbrains');
  assert.equal(sanitizePrefs({ fontPreset: 'classic' }, []).prefs.fontPreset, 'classic');
  assert.equal(sanitizePrefs({ fontPreset: 'unknown' }, []).prefs.fontPreset, 'jetbrains');
  assert.equal(sanitizePrefs(null, []).prefs.anchor, 'custom');
  for (const anchor of ['custom', 'top-center', 'slot-1', 'slot-2', 'slot-3']) {
    assert.equal(sanitizePrefs({ anchor }, []).prefs.anchor, anchor);
  }
  assert.equal(sanitizePrefs({ anchor: 'slot-99' }, []).prefs.anchor, 'custom');

  assert.deepEqual(sanitizePrefs(null, []).prefs.positionSlots, [null, null, null]);
  assert.deepEqual(
    sanitizePrefs({ positionSlots: [{ x: 100.4, y: 200.6 }, { x: 'bad', y: 0 }, { x: -40, y: 15 }] }, []).prefs
      .positionSlots,
    [{ x: 100, y: 201 }, null, { x: -40, y: 15 }]
  );
});

test('supabase auth service translates errors including OTP expiry to clear Portuguese messages', () => {
  assert.equal(isSupabaseConfigured, false);
  assert.ok(translateAuthError('Invalid login credentials').includes('E-mail ou senha incorretos'));
  assert.ok(translateAuthError('Email not confirmed').includes('Confirme seu e-mail'));
  assert.ok(translateAuthError('User already registered').includes('já possui uma conta'));
  assert.ok(translateAuthError('Token has expired or is invalid').includes('Código inválido ou expirado'));
  assert.ok(translateAuthError('Failed to fetch').includes('Sem conexão'));
});

test('operational AI context packs divergences, parameters, sector focus, and keyword-matched PDF excerpts', () => {
  const aiModule = moduleAt('../src/modules/ai/ai.ts', {
    require: (id) => {
      if (id.includes('tauri')) return { tauriService: { isNative: false } };
      if (id.includes('interaction-model')) return { firstNames: (v) => v, welcomeKey: () => 'k', welcomeText: (v) => v };
      if (id.includes('config')) {
        return {
          SECTORS: [
            { id: 'producao', label: 'Produção' },
            { id: 'controle-qualidade', label: 'Controle de Qualidade' },
            { id: 'atendimento-externo', label: 'Atendimento Externo' },
            { id: 'gerencia', label: 'Gerência' }
          ]
        };
      }
      throw new Error(`Unexpected require: ${id}`);
    }
  });

  const longDoc = [
    'Resumo inicial do contrato municipal de recadastramento.',
    'A'.repeat(3000),
    'Cláusula de testada e recuo frontal: divergência obrigatória acima de 0,50 m.',
    'B'.repeat(3000)
  ].join('\n\n');

  const ctx = aiModule.buildOperationalContext({
    city: {
      id: 'cidade-teste',
      name: 'Cidade Exemplo',
      source: 'Manual_Divergencias.pdf',
      items: [{ key: 'area-1', category: 'Área do lote', text: 'Área diverge da planta cadastral.' }],
      documentText: longDoc
    },
    projectDisplayName: 'Cidade Exemplo',
    guidance: {
      parameters: [{ title: 'Tolerância de área', text: 'Até 5% conforme norma local.' }],
      notes: { 'Área do lote': 'Conferir matrícula antes de aplicar.' }
    },
    sector: 'controle-qualidade',
    question: 'Qual regra vale para recuo frontal e testada?'
  });

  assert.equal(ctx.projeto, 'Cidade Exemplo');
  assert.equal(ctx.setor.nome, 'Controle de Qualidade');
  assert.equal(ctx.resumoProjeto.totalDivergencias, 1);
  assert.equal(ctx.divergenciasPorCategoria['Área do lote'].length, 1);
  assert.equal(ctx.parametros.length, 1);
  assert.ok(ctx.trechosDocumentoPdf.includes('recuo frontal'));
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

test('rebuilt radial frame builder computes AA-padded bounded polygons across modes and screen sides', () => {
  for (const left of [false, true]) {
    for (const mode of ['compact', 'home', 'workspace', 'picker']) {
      const count = mode === 'home' || mode === 'compact' ? 5 : mode === 'picker' ? 4 : 0;
      const frame = computeRadialFrame(mode, left, count);
      assert.ok(frame.geometry.width > 0 && frame.geometry.height > 0);
      assert.equal(frame.petals.length, count);
      const expectedPolys = mode === 'home' || mode === 'picker' ? 1 + count : 1;
      assert.equal(frame.polygons.length, expectedPolys);
      for (const poly of frame.polygons) {
        assert.ok(poly.length >= 3 && poly.length <= 128);
        for (const [x, y] of poly) {
          assert.ok(x >= 0 && x <= frame.geometry.width);
          assert.ok(y >= 0 && y <= frame.geometry.height);
        }
      }
    }
    const closingFrame = computeRadialFrame('compact', left, 5, true);
    assert.equal(closingFrame.polygons.length, 6);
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
