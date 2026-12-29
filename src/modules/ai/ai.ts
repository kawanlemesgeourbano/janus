import { tauriService, type AgentConfig } from '../../services/tauri';
import { firstNames, welcomeKey, welcomeText } from '../../models/interaction-model.mjs';
import { SECTORS, type City, type Guidance, type SectorId } from '../../app/config';

export type ChatMessage = { role: 'user' | 'assistant' | 'error'; text: string };

export const PROVIDER_DEFAULTS: Record<string, string> = {
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  compatible: ''
};

const SECTOR_GUIDANCE: Record<Exclude<SectorId, ''>, string> = {
  producao: 'Foco em execução ágil: indicar qual texto oficial de divergência aplicar, critérios objetivos e preenchimento prático.',
  'controle-qualidade':
    'Foco em auditoria e conferência técnica: destacar tolerâncias, regras de validação, inconsistências comuns e aderência estrita aos critérios.',
  'atendimento-externo':
    'Foco em comunicação clara e apoio a demandas externas: explicar regras e divergências de forma didática e rastreável.',
  gerencia: 'Foco em visão consolidada, padronização entre equipes e resumo objetivo de critérios contratuais.'
};

export const CHAT_QUICK_PROMPTS = [
  'Qual divergência oficial devo usar para diferença de área?',
  'Resuma os principais critérios e parâmetros deste projeto.',
  'Quais pontos de atenção do projeto são mais relevantes para o meu setor?'
];

export function providerFormatHelp(provider: string) {
  return provider === 'compatible'
    ? 'Use a URL base antes de /chat/completions. Compatível com esse formato; APIs proprietárias podem exigir outro adaptador. HTTP é permitido apenas em localhost.'
    : 'Endereço oficial do provedor. Para usar outro endereço, escolha API compatível.';
}

function normalizeSearch(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Selects the most relevant excerpts from the imported PDF divergence document
 * based on the user's question, always preserving an opening overview within budget.
 */
export function selectDocumentExcerpts(documentText: string | undefined, question: string, maxChars = 24000): string {
  const raw = (documentText ?? '').trim();
  if (!raw) return '';
  if (raw.length <= maxChars) return raw;

  const keywords = Array.from(
    new Set(
      normalizeSearch(question)
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 3)
    )
  );

  const chunks = raw
    .split(/\n{2,}/)
    .map((c) => c.trim())
    .filter(Boolean);

  if (chunks.length <= 1) {
    return raw.slice(0, maxChars);
  }

  const scored = chunks.map((text, idx) => {
    const norm = normalizeSearch(text);
    let score = idx === 0 ? 3 : 0;
    for (const kw of keywords) {
      if (norm.includes(kw)) score += 2;
    }
    return { idx, text, score };
  });

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);

  const chosen: { idx: number; text: string }[] = [];
  let used = 0;
  for (const item of scored) {
    if (used + item.text.length + 2 > maxChars) continue;
    chosen.push({ idx: item.idx, text: item.text });
    used += item.text.length + 2;
    if (used >= maxChars * 0.92) break;
  }

  chosen.sort((a, b) => a.idx - b.idx);
  return chosen.map((c) => c.text).join('\n\n').slice(0, maxChars);
}

export type OperationalContextInput = {
  city: City;
  projectDisplayName: string;
  guidance: Guidance;
  sector: SectorId;
  question: string;
};

/**
 * Builds a structured operational reference payload from the active project's
 * divergences, parameters, category guidance notes, PDF document text, and sector.
 */
export function buildOperationalContext({
  city,
  projectDisplayName,
  guidance,
  sector,
  question
}: OperationalContextInput) {
  const sectorMeta = SECTORS.find((s) => s.id === sector);
  const groupedDivergences: Record<string, { chave: string; textoOficial: string }[]> = {};

  for (const item of city.items ?? []) {
    const cat = item.category || 'Geral';
    (groupedDivergences[cat] ??= []).push({
      chave: item.key,
      textoOficial: item.text
    });
  }

  const documentExcerpt = selectDocumentExcerpts(city.documentText, question);

  return {
    projeto: projectDisplayName,
    fonte: city.source || 'Cadastro local',
    setor: sectorMeta
      ? {
          id: sectorMeta.id,
          nome: sectorMeta.label,
          focoOperacional: SECTOR_GUIDANCE[sectorMeta.id]
        }
      : { id: '', nome: 'Não definido', focoOperacional: 'Apoio operacional geral de cadastramento imobiliário.' },
    resumoProjeto: {
      totalDivergencias: city.items?.length ?? 0,
      totalCategorias: Object.keys(groupedDivergences).length,
      totalParametros: guidance.parameters?.length ?? 0,
      possuiDocumentoPdf: Boolean(city.documentText?.trim())
    },
    divergenciasPorCategoria: groupedDivergences,
    orientacoesPorCategoria: guidance.notes ?? {},
    parametros: guidance.parameters ?? [],
    trechosDocumentoPdf: documentExcerpt || undefined
  };
}

export async function checkAiConnection(legacyModel: string): Promise<AgentConfig | null> {
  if (!tauriService.isNative) return null;
  try {
    return await tauriService.aiStatus(legacyModel);
  } catch {
    return null;
  }
}

export async function connectAiAgent(key: string, config: AgentConfig): Promise<AgentConfig> {
  if (!tauriService.isNative) {
    throw Error('Conecte pelo aplicativo Windows.');
  }
  const cleanConfig: AgentConfig = {
    provider: config.provider,
    baseUrl: config.baseUrl.trim().replace(/\/$/, ''),
    model: config.model.trim(),
    ...(config.temperature !== undefined ? { temperature: config.temperature } : {}),
    ...(config.maxTokens !== undefined ? { maxTokens: config.maxTokens } : {})
  };
  if (!cleanConfig.model || !cleanConfig.baseUrl) {
    throw Error('Preencha o endereço da API e o modelo.');
  }
  return tauriService.aiConnect(key.trim(), cleanConfig);
}

export async function testAiConnection(
  key: string,
  config: AgentConfig,
  legacyModel: string
): Promise<string> {
  if (!tauriService.isNative) {
    throw Error('O teste de conexão está disponível no aplicativo nativo.');
  }
  const cleanConfig: AgentConfig = {
    provider: config.provider,
    baseUrl: config.baseUrl.trim().replace(/\/$/, ''),
    model: config.model.trim(),
    ...(config.temperature !== undefined ? { temperature: config.temperature } : {}),
    ...(config.maxTokens !== undefined ? { maxTokens: config.maxTokens } : {})
  };
  if (!cleanConfig.model || !cleanConfig.baseUrl) {
    throw Error('Preencha o endereço da API e o modelo.');
  }
  return tauriService.aiTestConnection(cleanConfig, key.trim() ? key.trim() : null, legacyModel);
}

export async function disconnectAiAgent(): Promise<void> {
  if (tauriService.isNative) {
    await tauriService.aiRemove();
  }
}

export async function sendAiMessage(
  question: string,
  history: ChatMessage[],
  reference: unknown,
  legacyModel: string
): Promise<string> {
  const previous = history
    .filter((m) => m.role !== 'error')
    .slice(-12)
    .map((m) => `${m.role === 'user' ? 'Usuário' : 'Janus'}: ${m.text}`)
    .join('\n')
    .slice(-24000);
  const context = JSON.stringify({ conversaAnterior: previous, referencia: reference }).slice(0, 280000);
  return tauriService.aiAsk(question, context, legacyModel, false);
}

export async function requestHourlyWelcome(
  agent: AgentConfig,
  displayName: string,
  legacyModel: string
): Promise<{ key: string; text: string } | null> {
  if (!tauriService.isNative) return null;
  const now = new Date();
  const key = welcomeKey(agent, displayName, now);
  const result = await tauriService.aiAsk(
    'Crie uma recepção breve e acolhedora para este momento do dia.',
    JSON.stringify({ nome: firstNames(displayName), hora: now.getHours(), minuto: now.getMinutes() }),
    legacyModel,
    true
  );
  const text = welcomeText(result);
  return text ? { key, text } : null;
}
