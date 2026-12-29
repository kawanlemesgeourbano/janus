import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DEFAULT_JANUS_AI_CONFIG,
  JANUS_AI_KIND,
  JANUS_AI_PLUGIN_ID,
  TOOL_CATEGORIES,
  parseJanusAiPlugin,
  sanitizeJanusAiConfig
} from '../src/models/janus-ai-model.mjs';
import { parseModulePlugin } from '../src/models/plugin-model.mjs';

test('official janus-ai plugin descriptor passes strict contract validation', () => {
  const raw = JSON.parse(readFileSync(new URL('../plugins/janus-ai/plugin.json', import.meta.url), 'utf8'));
  const parsed = parseJanusAiPlugin(raw);
  assert.equal(parsed.id, JANUS_AI_PLUGIN_ID);
  assert.equal(parsed.kind, JANUS_AI_KIND);
  assert.deepEqual(parsed.permissions, ['agent.geospatial', 'service.local']);

  assert.throws(() => parseJanusAiPlugin({ ...raw, permissions: ['agent.geospatial', 'shell.exec'] }));
  assert.throws(() => parseJanusAiPlugin({ ...raw, extraField: true }));
});

test('janus-ai ID is reserved against generic modular plugin manifests', () => {
  assert.throws(() =>
    parseModulePlugin({
      schema: 1,
      id: 'janus-ai',
      kind: 'interface.theme',
      name: 'Fake JanusAI',
      description: 'Should be rejected as reserved ID',
      permissions: ['interface.theme'],
      tokens: { accent: '#123456' }
    })
  );
});

test('janus-ai config sanitizer clamps timeouts, strips nulls, and defaults to read_only', () => {
  assert.deepEqual(sanitizeJanusAiConfig(null), DEFAULT_JANUS_AI_CONFIG);
  assert.equal(sanitizeJanusAiConfig({ permissionProfile: 'admin' }).permissionProfile, 'read_only');
  assert.equal(sanitizeJanusAiConfig({ permissionProfile: 'export_safe' }).permissionProfile, 'export_safe');
  assert.equal(sanitizeJanusAiConfig({ timeoutSeconds: 5 }).timeoutSeconds, 10);
  assert.equal(sanitizeJanusAiConfig({ timeoutSeconds: 9999 }).timeoutSeconds, 300);
  assert.equal(sanitizeJanusAiConfig({ pythonPath: '  /usr/bin/python3  ' }).pythonPath, '/usr/bin/python3');
  assert.equal(sanitizeJanusAiConfig({ pythonPath: 'bad\0path' }).pythonPath, '');
  assert.equal(TOOL_CATEGORIES.length, 8);
});
