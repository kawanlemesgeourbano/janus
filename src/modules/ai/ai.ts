import { tauriService, type AgentConfig } from '../../services/tauri';
import { firstNames, welcomeKey, welcomeText } from '../../models/interaction-model.mjs';

export type ChatMessage = { role: 'user' | 'assistant' | 'error'; text: string };

export const PROVIDER_DEFAULTS: Record<string, string> = {
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  compatible: ''
};

export function providerFormatHelp(provider: string) {
  return provider === 'compatible'
    ? 'Use a URL base antes de /chat/completions. Compatível com esse formato; APIs proprietárias podem exigir outro adaptador. HTTP é permitido apenas em localhost.'
    : 'Endereço oficial do provedor. Para usar outro endereço, escolha API compatível.';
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
    model: config.model.trim()
  };
  if (!cleanConfig.model || !cleanConfig.baseUrl) {
    throw Error('Preencha o endereço da API e o modelo.');
  }
  return tauriService.aiConnect(key.trim(), cleanConfig);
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
    .slice(-30000);
  const context = JSON.stringify({ conversaAnterior: previous, referencia: reference });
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
