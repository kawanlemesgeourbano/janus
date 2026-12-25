<script lang="ts">
  import Modal from '../../components/common/Modal.svelte';
  import Card from '../../components/common/Card.svelte';
  import Button from '../../components/common/Button.svelte';
  import FontsPanel from '../fonts/FontsPanel.svelte';
  import type { FontRole } from '../fonts/fonts';
  import { connectAiAgent, disconnectAiAgent, PROVIDER_DEFAULTS, providerFormatHelp } from '../ai/ai';
  import { agentLabel } from '../../models/interaction-model.mjs';
  import { tauriService } from '../../services/tauri';
  import { FONT_PRESETS, SECTORS, type FontPreset, type SectorId, type SettingsSection } from '../../app/config';
  import {
    activeModal,
    activePage,
    aiBusy,
    aiStatusMessage,
    authUser,
    configureAppShortcuts,
    connectedAgent,
    fontStatus,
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
    closeChat,
    dockWindow,
    openChat,
    rebuildRadialSide,
    setCompact,
    showPage,
    showRadial,
    syncRadialAgentName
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

  let open = $derived($activeModal === 'settings');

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
      agentKey = '';
    }
  });

  function closeModal() {
    activeModal.set(null);
    if ($radialShown) void showRadial(false);
  }

  function handleSectionKeydown(e: KeyboardEvent, current: SettingsSection) {
    const visible: SettingsSection[] = $fontStatus.enabled
      ? ['general', 'window', 'shortcuts', 'agent', 'fonts']
      : ['general', 'window', 'shortcuts', 'agent'];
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

  async function handleRememberPosition() {
    if (!tauriService.isNative) {
      notify('Disponível no aplicativo Windows.');
      return;
    }
    const p = await tauriService.outerPosition();
    updatePrefs((d) => {
      d.position = { x: p.x, y: p.y };
      d.anchor = 'custom';
    });
    reactMascot('proud', 'pin');
    notify('Posição atual guardada.');
  }

  async function handleConnectAi() {
    if ($aiBusy) return;
    aiBusy.set(true);
    aiStatusMessage.set('Testando conexão com o provedor…');
    try {
      const cfg = await connectAiAgent(agentKey, {
        provider: agentProvider,
        baseUrl: agentUrl,
        model: agentModel
      });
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
  maxWidth="460px"
  onclose={closeModal}
>
  {#snippet headerExtra()}
    <div class="settings-nav" role="tablist" aria-label="Grupos de configurações" style="padding:10px 0 0;border:0;">
      {#each [
        ['general', 'Geral'],
        ['window', 'Janela'],
        ['shortcuts', 'Atalhos'],
        ['agent', $connectedAgent ? agentLabel($connectedAgent) : 'Agente IA'],
        ...($fontStatus.enabled ? [['fonts', 'Fontes']] : [])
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
        <select
          id="settings-sector"
          aria-label="Setor de atuação"
          value={$prefs.sector}
          onchange={(e) => setSector((e.currentTarget as HTMLSelectElement).value as SectorId)}
        >
          <option value="">Não definido</option>
          {#each SECTORS as sector (sector.id)}
            <option value={sector.id}>{sector.label}</option>
          {/each}
        </select>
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
    {:else if $settingsSection === 'window'}
      <Card title="Posição da janela" description="Por padrão o Janus fica exatamente onde você deixar. Se preferir, ajuste para um canto fixo.">
        <label class="field-label" style="margin-top:4px;" for="anchor">ONDE FICAR</label>
        <select
          id="anchor"
          value={$prefs.anchor}
          onchange={(e) => void handleAnchorChange((e.currentTarget as HTMLSelectElement).value)}
        >
          <option value="custom">Onde eu deixar (padrão · livre)</option>
          <option value="top-right">Canto superior direito</option>
          <option value="top-left">Canto superior esquerdo</option>
          <option value="bottom-right">Canto inferior direito</option>
          <option value="bottom-left">Canto inferior esquerdo</option>
        </select>
        <div class="position-buttons">
          <Button variant="secondary" onclick={() => void handleRememberPosition()}>Guardar posição atual</Button>
          <Button variant="secondary" onclick={() => void dockWindow(true)}>Voltar à posição salva</Button>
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

      <Card title="Aparência">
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
            <small>Fundo discreto e textos legíveis.</small>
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

        <label class="field-label" style="margin-top:10px;" for="settings-font-preset">FONTE DA INTERFACE</label>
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

        <div style="display:flex;gap:8px;margin-top:12px;">
          <Button variant="primary" disabled={$aiBusy} onclick={() => void handleConnectAi()}>
            Confirmar e conectar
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
    {:else if $settingsSection === 'fonts'}
      <FontsPanel {onSelectFont} {onRestoreFont} />
    {/if}
  </div>
</Modal>
