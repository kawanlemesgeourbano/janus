// Layer 3: Pure contract, validators, and domain metadata for the JanusAI geospatial plugin.
export const JANUS_AI_PLUGIN_ID = 'janus-ai';
export const JANUS_AI_KIND = 'agent.geospatial';
export const JANUS_AI_PERMISSIONS = ['agent.geospatial', 'service.local'];
export const JANUS_AI_PLUGIN_URL =
  'https://raw.githubusercontent.com/kawanlemesgeourbano/janus/main/plugins/janus-ai/janus-ai.janus-plugin.json';

export const PERMISSION_PROFILES = ['read_only', 'export_safe', 'write_guarded'];

export const TOOL_CATEGORIES = [
  { id: 'spatial', label: 'Análise espacial', description: 'Sobreposições, interseções e relações topológicas.' },
  { id: 'geometry', label: 'Geometrias', description: 'Validação geométrica, integridade e diagnóstico de erros.' },
  { id: 'cadastre', label: 'Dados cadastrais', description: 'Contagem de feições, atributos e cruzamento cadastral.' },
  { id: 'area', label: 'Cálculo de áreas', description: 'Áreas e perímetros geodésicos ou projetados por CRS.' },
  { id: 'ocr', label: 'OCR e documentos', description: 'Extração e conferência de valores de documentos e planilhas.' },
  { id: 'conversion', label: 'Conversão de arquivos', description: 'Exportação controlada para GeoPackage, GeoJSON e CSV.' },
  { id: 'reports', label: 'Relatórios', description: 'Tabelas de divergências e relatórios técnicos auditáveis.' },
  { id: 'qgis', label: 'QGIS', description: 'Conexão com projeto QGIS aberto, camadas e inspeção.' }
];

const text = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const keys = (v, allowed) =>
  Boolean(v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).every((k) => allowed.includes(k)));

export function parseJanusAiPlugin(value) {
  if (!keys(value, ['schema', 'id', 'kind', 'name', 'description', 'permissions'])) {
    throw Error('Descrição do plugin JanusAI inválida.');
  }
  if (
    value.schema !== 1 ||
    value.id !== JANUS_AI_PLUGIN_ID ||
    value.kind !== JANUS_AI_KIND ||
    value.name !== 'JanusAI' ||
    !text(value.description, 300) ||
    JSON.stringify(value.permissions) !== JSON.stringify(JANUS_AI_PERMISSIONS)
  ) {
    throw Error('Plugin JanusAI incompatível com esta versão do Janus.');
  }
  return value;
}

export async function verifyJanusAiPlugin(envelope, publicHex) {
  if (
    !envelope ||
    typeof envelope.payload !== 'string' ||
    envelope.payload.length > 32768 ||
    !/^(?:[a-f0-9]{2})+$/i.test(envelope.payload) ||
    !/^[a-f0-9]{128}$/i.test(envelope.signature)
  ) {
    throw Error('Pacote do plugin JanusAI inválido.');
  }
  const decode = (hex) => Uint8Array.from(hex.match(/../g), (byte) => parseInt(byte, 16));
  const key = await crypto.subtle.importKey('raw', decode(publicHex.trim()), 'Ed25519', false, ['verify']);
  const payload = decode(envelope.payload);
  if (!(await crypto.subtle.verify('Ed25519', key, decode(envelope.signature), payload))) {
    throw Error('Assinatura do plugin JanusAI inválida.');
  }
  return parseJanusAiPlugin(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(payload)));
}

export const DEFAULT_JANUS_AI_CONFIG = {
  permissionProfile: 'read_only',
  pythonPath: '',
  qgisPath: '',
  timeoutSeconds: 60,
  autoStartSidecar: false
};

export function sanitizeJanusAiConfig(raw) {
  const next = { ...DEFAULT_JANUS_AI_CONFIG };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return next;

  if (typeof raw.permissionProfile === 'string' && PERMISSION_PROFILES.includes(raw.permissionProfile)) {
    next.permissionProfile = raw.permissionProfile;
  }
  if (typeof raw.pythonPath === 'string' && raw.pythonPath.length <= 500 && !raw.pythonPath.includes('\0')) {
    next.pythonPath = raw.pythonPath.trim();
  }
  if (typeof raw.qgisPath === 'string' && raw.qgisPath.length <= 500 && !raw.qgisPath.includes('\0')) {
    next.qgisPath = raw.qgisPath.trim();
  }
  if (Number.isFinite(raw.timeoutSeconds)) {
    next.timeoutSeconds = Math.max(10, Math.min(300, Math.round(Number(raw.timeoutSeconds))));
  }
  if (typeof raw.autoStartSidecar === 'boolean') {
    next.autoStartSidecar = raw.autoStartSidecar;
  }
  return next;
}
