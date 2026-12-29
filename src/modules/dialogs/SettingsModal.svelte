<script lang="ts">
  import Modal from '../../components/common/Modal.svelte';
  import Card from '../../components/common/Card.svelte';
  import Button from '../../components/common/Button.svelte';
  import FontsPanel from '../fonts/FontsPanel.svelte';
  import type { FontRole } from '../fonts/fonts';
  import { connectAiAgent, disconnectAiAgent, PROVIDER_DEFAULTS, providerFormatHelp, testAiConnection } from '../ai/ai';
  import { agentLabel } from '../../models/interaction-model.mjs';
  import { tauriService } from '../../services/tauri';
  import {
    FONT_PRESETS,
    SELF_SELECTABLE_SECTORS,
    type FontPreset,
    type SectorId,
    type SettingsSection
  } from '../../app/config';
  import {
    activeModal,
    activePage,
    aiBusy,
    aiStatusMessage,
    authUser,
    configureAppShortcuts,
    connectedAgent,
    notify,
    openLoginScreen,
    openPreferencesOnboarding,
    prefs,
    radialShown,
    reactMascot,
    savePrefs,
    setCornerMode,
    setFontPreset,
    setSector,
    setTheme,
    settingsSection,
    shortcutError,
    signOutAccount,
    systemName,
    updatePrefs,
    updaterStatus
  } from '../../app/state';
  import {
    clearPositionSlot,
    closeChat,
    dockWindow,
    openChat,
    rebuildRadialSide,
    savePositionSlot,
    setCompact,
    showPage,
    showRadial,
    syncRadialAgentName,
    usePositionSlot
  } from '../../app/navigation';

  let {
    onCheckUpdate,
    onToggleAutoUpdate,
    onApplyUpdate,
    onSelectFont,
    onRestoreFont
  }: {
    onCheckUpdate: () => void;
    onToggleAutoUpdate: (enabled: boolean) => void;
    onApplyUpdate: () => void;
    onSelectFont: (role: FontRole, file: File) => void;
    onRestoreFont: (role: FontRole) => void;
  } = $props();

  let agentProvider = $state('gemini');
  let agentUrl = $state(PROVIDER_DEFAULTS.gemini);
  let agentKey = $state('');
  let agentModel = $state('gemini-flash-latest');
  let agentTemperature = $state('0.2');
  let agentMaxTokens = $state('2048');

  let open = $derived($activeModal === 'settings');
  let isAdminGerencia = $derived($authUser?.adminSector === 'gerencia');

  $effect(() => {
    if (open) {
      const cfg = $connectedAgent ?? {
        provider: 'gemini',
        baseUrl: PROVIDER_DEFAULTS.gemini,
        model: $prefs.geminiModel
      };
      agentProvider = cfg.provider;
      agentUrl = cfg.baseUrl;
      agentModel = cfg.model;
      agentTemperature = cfg.temperature !== undefined ? String(cfg.temperature) : '0.2';
      agentMaxTokens = cfg.maxTokens !== undefined ? String(cfg.maxTokens) : '2048';
      agentKey = '';
    }
  });

  function buildAgentDraft() {
    const tempNum = Number(agentTemperature);
    const maxNum = Number(agentMaxTokens);
    return {
      provider: agentProvider,
      baseUrl: agentUrl,
      model: agentModel,
      ...(agentTemperature.trim() !== '' && Number.isFinite(tempNum) ? { temperature: tempNum } : {}),
      ...(agentMaxTokens.trim() !== '' && Number.isFinite(maxNum) ? { maxTokens: Math.round(maxNum) } : {})
    };
  }

  function closeModal() {
    activeModal.set(null);
    if ($radialShown) void showRadial(false);
  }

  function handleSectionKeydown(e: KeyboardEvent, current: SettingsSection) {
    const visible: SettingsSection[] = ['general', 'appearance', 'window', 'shortcuts', 'agent'];
    const idx = visible.indexOf(current);
    let next = idx;
    if (e.key === 'ArrowRight') next = (idx + 1) % visible.length;
    else if (e.key === 'ArrowLeft') next = (idx + visible.length - 1) % visible.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = visible.length - 1;
    else return;
    e.preventDefault();
    settingsSection.set(visible[next]);
    document.getElementById(`settings-${visible[next]}-tab`)?.focus();
  }

  async function togglePinnedPref(checked: boolean) {
    updatePrefs((p) => {
      p.pinned = checked;
    });
    reactMascot('wink', checked ? 'pin' : 'unpin');
    try {
      if (tauriService.isNative) {
        await tauriService.setAlwaysOnTop(checked);
        if ($radialShown && checked) await dockWindow(true);
      }
    } catch {
      notify('Não foi possível fixar o painel.', true);
    }
  }

  async function handleAnchorChange(value: string) {
    updatePrefs((p) => {
      p.anchor = value;
    });
    await rebuildRadialSide();
    await dockWindow(true);
  }

  async function handleConnectAi() {
    if ($aiBusy) return;
    aiBusy.set(true);
    aiStatusMessage.set('Testando conexão com o provedor…');
    try {
      const cfg = await connectAiAgent(agentKey, buildAgentDraft());
      connectedAgent.set(cfg);
      updatePrefs((p) => {
        if (cfg.provider === 'gemini') p.geminiModel = cfg.model;
        p.welcomeAttempt = undefined;
        p.welcomeCache = undefined;
      });
      agentKey = '';
      aiStatusMessage.set('Conectado. Clique no rosto do Janus ou use Ctrl + Shift + Espaço para conversar.');
      syncRadialAgentName();
      reactMascot('wave', 'connected');
      await configureAppShortcuts();
      activeModal.set(null);
      await openChat();
    } catch (e) {
      aiStatusMessage.set(String(e));
      reactMascot('glitch', 'glitch');
    } finally {
      aiBusy.set(false);
    }
  }

  async function handleTestAi() {
    if ($aiBusy) return;
    aiBusy.set(true);
    aiStatusMessage.set('Testando conexão com o provedor…');
    try {
      const msg = await testAiConnection(agentKey, buildAgentDraft(), $prefs.geminiModel);
      aiStatusMessage.set(msg);
      reactMascot('happy', 'connected');
    } catch (e) {
      aiStatusMessage.set(String(e));
      reactMascot('glitch', 'glitch');
    } finally {
      aiBusy.set(false);
    }
  }

  async function handleRemoveAi() {
    if ($aiBusy) return;
    try {
      await disconnectAiAgent();
      connectedAgent.set(null);
      updatePrefs((p) => {
        p.welcomeCache = undefined;
      });
      agentKey = '';
      aiStatusMessage.set('Nenhum agente conectado.');
      syncRadialAgentName();
      await closeChat();
      await configureAppShortcuts();
    } catch {
      aiStatusMessage.set('Não foi possível remover a chave. Tente novamente.');
    }
  }
</script>

<Modal
  {open}
  id="preferences"
  title="Configurações"
  subtitle="As preferências são salvas automaticamente."
  closeLabel="Fechar configurações"
  maxWidth="480px"
  onclose={closeModal}
>
  {#snippet headerExtra()}
    <div class="settings-nav" role="tablist" aria-label="Grupos de configurações" style="padding:10px 0 0;border:0;">
      {#each [
        ['general', 'Geral'],
        ['appearance', 'Aparência'],
        ['window', 'Janela'],
        ['shortcuts', 'Atalhos'],
        ['agent', $connectedAgent ? agentLabel($connectedAgent) : 'Agente IA']
      ] as [id, label] (id)}
        <button
          id={`settings-${id}-tab`}
          type="button"
          role="tab"
          aria-selected={$settingsSection === id}
          tabindex={$settingsSection === id ? 0 : -1}
          onclick={() => settingsSection.set(id as SettingsSection)}
          onkeydown={(e) => handleSectionKeydown(e, id as SettingsSection)}
        >
          {label}
        </button>
      {/each}
    </div>
  {/snippet}

  <div style="display:flex;flex-direction:column;gap:10px;">
    {#if $settingsSection === 'general'}
      <Card title="Conta e acesso">
        <p class="small" style="margin:0 0 8px;">
          {#if $authUser}
            Conectado via Supabase: <strong>{$authUser.email}</strong>
          {:else}
            Usando <strong>conta local</strong> neste computador.
          {/if}
        </p>
        <div class="position-buttons">
          {#if $authUser}
            <Button variant="secondary" onclick={() => void signOutAccount()}>Sair da conta</Button>
          {:else}
            <Button variant="secondary" onclick={openLoginScreen}>Fazer login (Supabase)</Button>
          {/if}
          <Button variant="secondary" onclick={openPreferencesOnboarding}>Preferências iniciais</Button>
        </div>
      </Card>

      <Card title="Perfil e setor">
        <label class="field-label" style="margin-top:2px;" for="user-name">NOME DE EXIBIÇÃO</label>
        <input
          id="user-name"
          maxlength="100"
          placeholder="Usar nome do Windows"
          value={$prefs.name}
          oninput={(e) =>
            updatePrefs((p) => {
              p.name = (e.currentTarget as HTMLInputElement).value;
            })}
        />
        <p class="small">
          {$systemName
            ? `Nome do Windows: ${$systemName}`
            : 'O Windows não informou um nome de exibição. Você pode preencher acima.'}
        </p>

        <label class="field-label" style="margin-top:10px;" for="settings-sector">SETOR DE ATUAÇÃO</label>
        {#if isAdminGerencia}
          <div class="admin-sector-badge" role="status">
            <strong>Gerência</strong>
            <span>Atribuído pelo administrador via Supabase</span>
          </div>
        {:else}
          <select
            id="settings-sector"
            aria-label="Setor de atuação"
            value={$prefs.sector === 'gerencia' ? '' : $prefs.sector}
            onchange={(e) => setSector((e.currentTarget as HTMLSelectElement).value as SectorId)}
          >
            <option value="">Não definido</option>
            {#each SELF_SELECTABLE_SECTORS as sector (sector.id)}
              <option value={sector.id}>{sector.label}</option>
            {/each}
          </select>
        {/if}
      </Card>

      <Card title="Menus do painel" description="Escolha o que aparece no Janus. Os atalhos continuam disponíveis.">
        <label class="toggle">
          <span>
            <strong>Mostrar divergências</strong>
            <small>Lista e filtro das divergências do projeto.</small>
          </span>
          <input
            type="checkbox"
            checked={$prefs.showDivergences}
            onchange={(e) => {
              updatePrefs((p) => {
                p.showDivergences = (e.currentTarget as HTMLInputElement).checked;
              });
              showPage($activePage);
            }}
          />
        </label>
        <label class="toggle">
          <span>
            <strong>Mostrar parâmetros</strong>
            <small>Critérios e orientações do projeto.</small>
          </span>
          <input
            type="checkbox"
            checked={$prefs.showParameters}
            onchange={(e) => {
              updatePrefs((p) => {
                p.showParameters = (e.currentTarget as HTMLInputElement).checked;
              });
              showPage($activePage);
            }}
          />
        </label>
      </Card>

      <Card title="Personagem e sons">
        <label class="toggle">
          <span>
            <strong>Personagem animado</strong>
            <small>Desligue para remover o Janus e centralizar o nome no cabeçalho.</small>
          </span>
          <input
            type="checkbox"
            checked={$prefs.assistant}
            onchange={(e) => {
              const checked = (e.currentTarget as HTMLInputElement).checked;
              updatePrefs((p) => {
                p.assistant = checked;
              });
              void tauriService.setTracking(checked);
              if (checked) reactMascot('wave', 'wave');
            }}
          />
        </label>
        <label class="toggle">
          <span>
            <strong>Sons do Janus</strong>
            <small>Reações sonoras sintetizadas ao abrir, copiar, buscar e interagir.</small>
          </span>
          <input
            type="checkbox"
            checked={$prefs.sound}
            onchange={(e) => {
              const checked = (e.currentTarget as HTMLInputElement).checked;
              updatePrefs((p) => {
                p.sound = checked;
              });
              if (checked) reactMascot('happy', 'connected');
            }}
          />
        </label>
      </Card>

      <Card title="Ajudas do programa">
        <label class="toggle">
          <span>
            <strong>Mostrar ajudas</strong>
            <small>Exibir dicas de atalhos e descrições ao passar o mouse.</small>
          </span>
          <input
            type="checkbox"
            checked={$prefs.showHelp}
            onchange={(e) =>
              updatePrefs((p) => {
                p.showHelp = (e.currentTarget as HTMLInputElement).checked;
              })}
          />
        </label>
      </Card>

      <Card title="Atualizações">
        <label class="toggle">
          <span><strong>Verificar e baixar ao abrir</strong></span>
          <input
            type="checkbox"
            checked={$updaterStatus.automatic}
            disabled={!$updaterStatus.supported || $updaterStatus.busy}
            onchange={(e) => onToggleAutoUpdate((e.currentTarget as HTMLInputElement).checked)}
          />
        </label>
        <p class="small" role="status">{$updaterStatus.message}</p>
        <div class="position-buttons">
          <Button
            variant="secondary"
            disabled={!$updaterStatus.supported || $updaterStatus.busy}
            onclick={onCheckUpdate}
          >
            Verificar agora
          </Button>
          {#if $updaterStatus.ready}
            <Button variant="primary" style="width:auto;" disabled={$updaterStatus.busy} onclick={onApplyUpdate}>
              Atualizar e reabrir
            </Button>
          {/if}
        </div>
      </Card>
    {:else if $settingsSection === 'appearance'}
      <Card title="Tema e formato">
        <label class="toggle">
          <span>
            <strong>Tema escuro</strong>
            <small>Alterna entre o tema claro suave e o tema escuro.</small>
          </span>
          <input
            id="settings-dark-toggle"
            type="checkbox"
            checked={$prefs.theme === 'dark'}
            onchange={(e) => setTheme((e.currentTarget as HTMLInputElement).checked ? 'dark' : 'light')}
          />
        </label>
        <label class="toggle">
          <span>
            <strong>Cantos arredondados</strong>
            <small>Desative para usar cantos quadrados retos.</small>
          </span>
          <input
            id="rounded-corners-toggle"
            type="checkbox"
            checked={$prefs.corners === 'rounded'}
            onchange={(e) => setCornerMode((e.currentTarget as HTMLInputElement).checked ? 'rounded' : 'square')}
          />
        </label>
        <label class="toggle">
          <span>
            <strong>Transparência inteligente</strong>
            <small>Fundo discreto e textos sempre legíveis.</small>
          </span>
          <input
            type="checkbox"
            checked={$prefs.smartTransparency}
            onchange={(e) =>
              updatePrefs((p) => {
                p.smartTransparency = (e.currentTarget as HTMLInputElement).checked;
              })}
          />
        </label>

        <label class="range-label" for="opacity" style="display:flex;justify-content:space-between;font-size:11px;margin-top:12px;">
          <span>Opacidade do painel</span>
          <output>{$prefs.opacity}%</output>
        </label>
        <input
          id="opacity"
          type="range"
          min="0"
          max="100"
          value={$prefs.opacity}
          oninput={(e) =>
            updatePrefs(
              (p) => {
                p.opacity = Number((e.currentTarget as HTMLInputElement).value);
              },
              false
            )}
          onchange={() => void savePrefs()}
        />

        <label class="range-label" for="divergenceOpacity" style="display:flex;justify-content:space-between;font-size:11px;margin-top:8px;">
          <span>Opacidade dos conteúdos</span>
          <output>{$prefs.divergenceOpacity}%</output>
        </label>
        <input
          id="divergenceOpacity"
          type="range"
          min="0"
          max="100"
          value={$prefs.divergenceOpacity}
          oninput={(e) =>
            updatePrefs(
              (p) => {
                p.divergenceOpacity = Number((e.currentTarget as HTMLInputElement).value);
              },
              false
            )}
          onchange={() => void savePrefs()}
        />
      </Card>

      <Card title="Fontes">
        <label class="field-label" style="margin-top:2px;" for="settings-font-preset">FONTE BASE DA INTERFACE</label>
        <select
          id="settings-font-preset"
          aria-label="Fonte da interface"
          value={$prefs.fontPreset}
          onchange={(e) => setFontPreset((e.currentTarget as HTMLSelectElement).value as FontPreset)}
        >
          {#each FONT_PRESETS as preset (preset.id)}
            <option value={preset.id}>{preset.label}</option>
          {/each}
        </select>

        <div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--border-subtle);">
          <FontsPanel {onSelectFont} {onRestoreFont} />
        </div>
      </Card>
    {:else if $settingsSection === 'window'}
      <Card
        title="Posição da tela e do Janus"
        description="Escolha deixar onde largar, fixar no topo centralizado ou salvar até 3 posições favoritas."
      >
        <div class="anchor-mode-grid">
          <button
            type="button"
            class={['anchor-mode-btn', $prefs.anchor === 'custom' && 'active']}
            onclick={() => void handleAnchorChange('custom')}
          >
            <strong>Onde eu deixar</strong>
            <span>Posição livre atual</span>
          </button>
          <button
            type="button"
            class={['anchor-mode-btn', $prefs.anchor === 'top-center' && 'active']}
            onclick={() => void handleAnchorChange('top-center')}
          >
            <strong>Em cima centralizado</strong>
            <span>Topo central da tela</span>
          </button>
        </div>

        <span class="field-label" style="margin-top:12px;">3 SLOTS DE POSIÇÃO SALVA</span>
        <div class="slots-list">
          {#each [0, 1, 2] as idx (idx)}
            {@const slotKey = `slot-${idx + 1}`}
            {@const point = $prefs.positionSlots[idx]}
            {@const active = $prefs.anchor === slotKey}
            <div class={['slot-row', active && 'active']}>
              <div class="slot-info">
                <strong>Slot {idx + 1}</strong>
                <span>{point ? `Salvo (${point.x}, ${point.y})` : 'Vazio'}</span>
              </div>
              <div class="slot-actions">
                <Button
                  variant="secondary"
                  style="width:auto;padding:5px 9px;font-size:11px;"
                  onclick={() => void savePositionSlot(idx as 0 | 1 | 2)}
                >
                  Salvar atual
                </Button>
                {#if point}
                  <Button
                    variant={active ? 'primary' : 'secondary'}
                    style="width:auto;padding:5px 9px;font-size:11px;"
                    onclick={() => void usePositionSlot(idx as 0 | 1 | 2)}
                  >
                    {active ? 'Ativo' : 'Usar'}
                  </Button>
                  <Button
                    variant="ghost"
                    style="width:auto;padding:5px 7px;font-size:11px;"
                    aria-label={`Limpar Slot ${idx + 1}`}
                    onclick={() => clearPositionSlot(idx as 0 | 1 | 2)}
                  >
                    ×
                  </Button>
                {/if}
              </div>
            </div>
          {/each}
        </div>
      </Card>

      <Card title="Comportamento">
        <label class="toggle">
          <span>
            <strong>Fixar painel</strong>
            <small>Manter sobre as outras janelas.</small>
          </span>
          <input
            type="checkbox"
            checked={$prefs.pinned}
            onchange={(e) => void togglePinnedPref((e.currentTarget as HTMLInputElement).checked)}
          />
        </label>
        <label class="toggle">
          <span>
            <strong>Recolher automaticamente</strong>
            <small>Voltar à barra compacta ao sair com o mouse. Desative para manter aberto.</small>
          </span>
          <input
            type="checkbox"
            checked={$prefs.hover}
            onchange={(e) => {
              const checked = (e.currentTarget as HTMLInputElement).checked;
              updatePrefs((p) => {
                p.hover = checked;
              });
              if (!checked && !$radialShown) void setCompact(false);
            }}
          />
        </label>
      </Card>
    {:else if $settingsSection === 'shortcuts'}
      <Card title="Teclado">
        <label class="toggle">
          <span>
            <strong>Atalhos globais</strong>
            <small>{tauriService.isNative ? 'Usar mesmo em outro programa.' : 'Disponíveis no aplicativo Windows.'}</small>
          </span>
          <input
            type="checkbox"
            checked={$prefs.shortcuts}
            disabled={!tauriService.isNative}
            onchange={async (e) => {
              updatePrefs((p) => {
                p.shortcuts = (e.currentTarget as HTMLInputElement).checked;
              });
              await configureAppShortcuts();
            }}
          />
        </label>

        <label class="field-label" for="prefix">COMBINAÇÃO DAS CATEGORIAS</label>
        <select
          id="prefix"
          value={$prefs.prefix}
          disabled={!tauriService.isNative}
          onchange={async (e) => {
            updatePrefs((p) => {
              p.prefix = (e.currentTarget as HTMLSelectElement).value;
            });
            await configureAppShortcuts();
          }}
        >
          <option value="Control+Shift">Ctrl + Shift</option>
          <option value="Alt+Shift">Alt + Shift</option>
        </select>

        <p class="small">
          1 a 9 abre as categorias 1 a 9; 0 abre a categoria 10. Clique no atalho de um grupo para personalizar.
        </p>

        <dl class="shortcut-reference">
          <div><dt>Painel</dt><dd>Ctrl + Shift + D</dd></div>
          <div><dt>Chat</dt><dd>Ctrl + Shift + Espaço</dd></div>
          <div><dt>Pesquisa</dt><dd>Ctrl + Shift + F</dd></div>
        </dl>

        {#if $shortcutError}
          <p class="error" role="alert">{$shortcutError}</p>
        {/if}
      </Card>

      <Card title="Menu de seleção">
        <label class="toggle">
          <span>
            <strong>Mostrar orientações nos atalhos</strong>
            <small>Exibir as instruções abaixo do título ao abrir uma categoria pelo teclado.</small>
          </span>
          <input
            type="checkbox"
            checked={$prefs.showPickerGuidance}
            onchange={(e) =>
              updatePrefs((p) => {
                p.showPickerGuidance = (e.currentTarget as HTMLInputElement).checked;
              })}
          />
        </label>
      </Card>
    {:else if $settingsSection === 'agent'}
      <Card
        title="Seu agente IA"
        description="Opcional. Escolha o formato da API, informe o modelo e confirme para testar a conexão."
      >
        <label class="field-label" for="agent-provider">PROVEDOR / FORMATO</label>
        <select
          id="agent-provider"
          bind:value={agentProvider}
          onchange={() => {
            agentUrl = PROVIDER_DEFAULTS[agentProvider] ?? '';
            agentModel = agentProvider === 'gemini' ? $prefs.geminiModel : '';
            agentKey = '';
          }}
        >
          <option value="gemini">Google Gemini</option>
          <option value="openai">OpenAI</option>
          <option value="anthropic">Anthropic Claude</option>
          <option value="compatible">API compatível com Chat Completions</option>
        </select>

        <label class="field-label" for="agent-url">URL BASE DA API</label>
        <input
          id="agent-url"
          maxlength="500"
          readonly={agentProvider !== 'compatible'}
          placeholder="https://seu-provedor.example/v1"
          bind:value={agentUrl}
        />
        <p class="small">{providerFormatHelp(agentProvider)}</p>

        <label class="field-label" for="agent-key">CHAVE API</label>
        <input
          id="agent-key"
          type="password"
          autocomplete="off"
          placeholder="Cole a chave do provedor selecionado"
          bind:value={agentKey}
        />

        <label class="field-label" for="agent-model">MODELO</label>
        <input
          id="agent-model"
          maxlength="160"
          placeholder="Identificador do modelo no provedor"
          bind:value={agentModel}
        />

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:6px;">
          <div>
            <label class="field-label" style="margin-top:0;" for="agent-temperature">TEMPERATURA (0–2)</label>
            <input
              id="agent-temperature"
              type="number"
              min="0"
              max="2"
              step="0.1"
              placeholder="0.2"
              bind:value={agentTemperature}
            />
          </div>
          <div>
            <label class="field-label" style="margin-top:0;" for="agent-max-tokens">MÁX. TOKENS</label>
            <input
              id="agent-max-tokens"
              type="number"
              min="64"
              max="65536"
              step="128"
              placeholder="2048"
              bind:value={agentMaxTokens}
            />
          </div>
        </div>

        <div style="display:flex;gap:8px;margin-top:12px;">
          <Button variant="primary" disabled={$aiBusy} onclick={() => void handleConnectAi()}>
            Confirmar e conectar
          </Button>
          <Button
            variant="secondary"
            style="width:auto;padding:0 10px;flex-shrink:0;"
            disabled={$aiBusy}
            onclick={() => void handleTestAi()}
          >
            Testar
          </Button>
          <Button
            variant="secondary"
            style="width:38px;padding:0;flex-shrink:0;"
            disabled={$aiBusy}
            aria-label="Remover conexão IA"
            title={$prefs.showHelp ? 'Remover conexão IA' : undefined}
            onclick={() => void handleRemoveAi()}
          >
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
              <path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7" />
            </svg>
          </Button>
        </div>

        <p class="small" role="status">{$aiStatusMessage}</p>
      </Card>

      <Card title="Recepção do Janus">
        <label class="toggle">
          <span>
            <strong>Recepção criativa com IA</strong>
            <small>O agente cria uma frase breve conforme o horário (máx. 1 consulta por hora).</small>
          </span>
          <input
            type="checkbox"
            checked={$prefs.autoGreeting}
            onchange={(e) =>
              updatePrefs((p) => {
                p.autoGreeting = (e.currentTarget as HTMLInputElement).checked;
              })}
          />
        </label>
      </Card>

      <Card title="Seus dados" muted>
        <p class="small" style="margin:0;">
          A conexão e a chave ficam protegidas pelo Gerenciador de Credenciais do Windows. A cópia e os parâmetros continuam disponíveis sem IA.
        </p>
      </Card>
    {/if}
  </div>
</Modal>

<style>
  .admin-sector-badge {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 9px 11px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-accent);
    background: var(--accent-soft);
  }

  .admin-sector-badge strong {
    font-size: 12px;
    color: var(--accent);
  }

  .admin-sector-badge span {
    font-size: 10.5px;
    color: var(--ink-muted);
  }

  .anchor-mode-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
    margin-top: 6px;
  }

  .anchor-mode-btn {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    padding: 9px 10px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-control);
    background: var(--surface-card);
    color: var(--ink-primary);
    cursor: pointer;
    text-align: left;
    transition: border-color 0.16s ease, background 0.16s ease;
  }

  .anchor-mode-btn strong {
    font-size: 11.5px;
    font-weight: 700;
  }

  .anchor-mode-btn span {
    font-size: 10px;
    color: var(--ink-muted);
  }

  .anchor-mode-btn:hover {
    border-color: var(--accent);
  }

  .anchor-mode-btn.active {
    border-color: var(--accent);
    background: var(--accent-soft);
  }

  .anchor-mode-btn.active strong {
    color: var(--accent);
  }

  .slots-list {
    display: flex;
    flex-direction: column;
    gap: 7px;
    margin-top: 4px;
  }

  .slot-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 10px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-subtle);
    background: var(--surface-card);
  }

  .slot-row.active {
    border-color: var(--accent);
    background: var(--accent-soft);
  }

  .slot-info {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .slot-info strong {
    font-size: 11.5px;
    color: var(--ink-primary);
  }

  .slot-info span {
    font-size: 10px;
    color: var(--ink-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .slot-actions {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-shrink: 0;
  }
</style>
