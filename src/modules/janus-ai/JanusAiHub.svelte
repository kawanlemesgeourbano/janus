<script lang="ts">
  import { tick } from 'svelte';
  import Button from '../../components/common/Button.svelte';
  import Card from '../../components/common/Card.svelte';
  import Loading from '../../components/feedback/Loading.svelte';
  import GeoMapPreview from './GeoMapPreview.svelte';
  import { projectLabel } from '../../models/project-ui.mjs';
  import { agentLabel } from '../../models/interaction-model.mjs';
  import { TOOL_CATEGORIES } from '../../models/janus-ai-model.mjs';
  import { buildOperationalContext, sendAiMessage } from '../ai/ai';
  import { Sound } from '../avatar/sound';
  import {
    appendJanusAiLog,
    clearJanusAiLogs,
    janusAiDiagnostics,
    janusAiLastRun,
    janusAiLastToolResult,
    janusAiLogs,
    janusAiQgisStatus,
    janusAiRunHistory,
    janusAiTools,
    recordJanusAiRun
  } from './janus-ai';
  import {
    tauriService,
    type AuditHistoryEntry,
    type GeoPreviewPayload,
    type JanusAiConfig,
    type JanusAiRunResult,
    type QgisStatusInfo
  } from '../../services/tauri';
  import { APP_VERSION, SECTORS } from '../../app/config';
  import {
    activeCity,
    activeGuidance,
    aiBusy,
    chatHistories,
    chatOpen,
    connectedAgent,
    janusAiStatus,
    prefs,
    radialShown,
    reactMascot,
    setMascotActivity
  } from '../../app/state';
  import { closeChat, openSettings, toggleMaximize } from '../../app/navigation';

  let {
    onServiceAction,
    onSaveConfig,
    onSetupVenv,
    onInstallDeps
  }: {
    onServiceAction: (action: 'start' | 'stop' | 'ping') => void;
    onSaveConfig: (config: JanusAiConfig) => void;
    onSetupVenv: () => void;
    onInstallDeps: () => void;
  } = $props();

  type HubTab = 'chat' | 'tools' | 'project' | 'execution' | 'results';
  let activeTab = $state<HubTab>('chat');
  let selectedCategory = $state<string>('all');
  let question = $state('');
  let includeContext = $state(true);
  let transcriptEl: HTMLDivElement | undefined = $state();
  let runByMsgIndex = $state<Record<number, JanusAiRunResult>>({});

  // Geospatial data context inputs (standalone file or live QGIS layer)
  let sourcePath = $state('');
  let tablePath = $state('');
  let qgisLayerName = $state('');
  let selectedQgisProfile = $state('');
  let tolerancePct = $state('5');
  let toolBusy = $state(false);
  let qgisBusy = $state(false);
  let pendingExportConfirm = $state(false);
  let lastLoggedQgisState = '';

  // Phase 5: Interactive map preview, results filtering, export format, and persistent audit history
  let mapPreview = $state<GeoPreviewPayload | null>(null);
  let selectedFeatureId = $state('');
  let resultQuery = $state('');
  let onlyDivergent = $state(false);
  let exportFormat = $state<'csv' | 'md' | 'geojson' | 'json' | 'gpkg'>('csv');
  let auditEntries = $state<AuditHistoryEntry[]>([]);

  // Local editable draft synced from persisted plugin config
  let draftProfile = $state<JanusAiConfig['permissionProfile']>('read_only');
  let draftPythonPath = $state('');
  let draftQgisPath = $state('');
  let draftTimeout = $state(60);

  $effect(() => {
    const cfg = $janusAiStatus.config;
    draftProfile = cfg.permissionProfile;
    draftPythonPath = cfg.pythonPath;
    draftQgisPath = cfg.qgisPath;
    draftTimeout = cfg.timeoutSeconds;
  });

  $effect(() => {
    if (tauriService.isNative && !$janusAiQgisStatus && !qgisBusy) {
      void refreshQgisStatus(false);
    }
  });

  function bridgeStateLabel(state: QgisStatusInfo['bridgeState'] | undefined): string {
    switch (state) {
      case 'qgis_not_installed':
        return '1. QGIS não instalado';
      case 'qgis_closed':
        return '2. QGIS instalado, mas fechado';
      case 'bridge_disabled':
        return '3. QGIS aberto, adaptador desativado';
      case 'bridge_unavailable':
        return '4. Adaptador ativo, serviço indisponível';
      case 'connected':
        return '5. Conexão estabelecida';
      case 'standalone':
        return '6. Modo independente em funcionamento';
      default:
        return 'Verificando…';
    }
  }

  function libDiagLabel(key: string): string {
    const lib = $janusAiDiagnostics?.libraries?.[key];
    if (!lib) {
      return $janusAiStatus.sidecar.running ? 'Aguardando healthcheck' : 'Inicie o serviço Python';
    }
    return lib.detail;
  }

  async function refreshQgisStatus(verbose = true, profileOverride?: string) {
    if (!tauriService.isNative || qgisBusy) return;
    qgisBusy = true;
    try {
      const targetProfile = (profileOverride ?? selectedQgisProfile).trim() || null;
      const info = await tauriService.janusAiQgisStatus(targetProfile);
      janusAiQgisStatus.set(info);
      if (!selectedQgisProfile && info.activeProfile) {
        selectedQgisProfile = info.activeProfile;
      }
      if (verbose || lastLoggedQgisState !== info.bridgeState) {
        lastLoggedQgisState = info.bridgeState;
        appendJanusAiLog('info', `QGIS [${bridgeStateLabel(info.bridgeState)}]: ${info.message}`);
      }
    } catch (e) {
      appendJanusAiLog('error', String(e));
    } finally {
      qgisBusy = false;
    }
  }

  async function installQgisBridge() {
    if (!tauriService.isNative || qgisBusy) return;
    qgisBusy = true;
    try {
      const targetProfile = selectedQgisProfile.trim() || $janusAiQgisStatus?.activeProfile || null;
      const info = await tauriService.janusAiInstallQgisBridge(targetProfile);
      janusAiQgisStatus.set(info);
      lastLoggedQgisState = info.bridgeState;
      appendJanusAiLog(
        info.discovery.ok ? 'success' : 'warn',
        info.discovery.message || info.message
      );
    } catch (e) {
      appendJanusAiLog('error', String(e));
    } finally {
      qgisBusy = false;
    }
  }

  async function loadMapPreview() {
    if (!tauriService.isNative || !$janusAiStatus.sidecar.running) {
      appendJanusAiLog('warn', 'Inicie o serviço Python para carregar a visualização cartográfica.');
      return;
    }
    toolBusy = true;
    try {
      const data = await tauriService.janusAiPreviewLayer(
        sourcePath.trim() || null,
        qgisLayerName.trim() || null
      );
      mapPreview = data;
      appendJanusAiLog('success', `Mapa carregado: ${data.layer} (${data.returned_features} feições).`);
    } catch (e) {
      appendJanusAiLog('error', String(e));
    } finally {
      toolBusy = false;
    }
  }

  async function refreshAuditHistory() {
    if (!tauriService.isNative || !$janusAiStatus.sidecar.running) return;
    try {
      const res = await tauriService.janusAiAuditHistory();
      auditEntries = res.entries ?? [];
    } catch (e) {
      appendJanusAiLog('warn', String(e));
    }
  }

  async function executeTool(toolName: string, confirmed = false) {
    if (toolBusy) return;
    if (!tauriService.isNative || !$janusAiStatus.sidecar.running) {
      appendJanusAiLog('warn', 'Inicie o serviço Python local do JanusAI antes de executar ferramentas.');
      activeTab = 'execution';
      return;
    }
    if (toolName === 'export_results' && !confirmed) {
      pendingExportConfirm = true;
      return;
    }
    pendingExportConfirm = false;
    toolBusy = true;
    appendJanusAiLog('info', `Executando ferramenta controlada: ${toolName}…`);
    try {
      const args: Record<string, unknown> = {};
      if (sourcePath.trim()) args.source_path = sourcePath.trim();
      if (qgisLayerName.trim()) args.layer_name = qgisLayerName.trim();
      if (tablePath.trim()) args.table_path = tablePath.trim();
      const tol = Number(tolerancePct);
      if (Number.isFinite(tol) && tol >= 0) args.tolerance_pct = tol;
      if (toolName === 'export_results') {
        const lastRows = Array.isArray($janusAiLastToolResult?.rows) ? $janusAiLastToolResult.rows : [];
        args.format = exportFormat;
        args.filename = 'janus_ai_divergencias';
        args.rows = lastRows;
      }
      const res = await tauriService.janusAiExecuteTool(toolName, args, confirmed);
      janusAiLastToolResult.set(res);
      const failedCount = Number(res.failed_count ?? 0);
      const processedCount = Number(res.processed_count ?? (Array.isArray(res.rows) ? res.rows.length : 0));
      if (failedCount > 0) {
        appendJanusAiLog(
          'warn',
          `${toolName} concluída com resultado PARCIAL: ${processedCount} processada(s), ${failedCount} feição(ões) com erro isolado.`
        );
      } else {
        appendJanusAiLog('success', `Ferramenta ${toolName} concluída (auditoria completa).`);
      }
      void refreshAuditHistory();
      if (toolName !== 'export_results' && (sourcePath.trim() || qgisLayerName.trim()) && !mapPreview) {
        void loadMapPreview();
      }
      activeTab = 'results';
      reactMascot('respond', 'response');
    } catch (e) {
      appendJanusAiLog('error', `${toolName}: ${String(e)}`);
      reactMascot('glitch', 'glitch');
    } finally {
      toolBusy = false;
    }
  }

  let resultRows = $derived(
    Array.isArray($janusAiLastToolResult?.rows)
      ? ($janusAiLastToolResult.rows as Record<string, unknown>[])
      : []
  );

  let resultFeatureErrors = $derived(
    Array.isArray($janusAiLastToolResult?.feature_errors)
      ? ($janusAiLastToolResult.feature_errors as Record<string, unknown>[])
      : []
  );

  let resultIsPartial = $derived(
    Boolean($janusAiLastToolResult && $janusAiLastToolResult.is_complete === false)
  );

  let filteredResultRows = $derived.by(() => {
    const q = resultQuery.trim().toLowerCase();
    return resultRows.filter((row) => {
      if (onlyDivergent && 'divergent' in row && !row.divergent) return false;
      if (!q) return true;
      return Object.values(row).some((v) => String(v ?? '').toLowerCase().includes(q));
    });
  });

  let divergentIds = $derived.by(() => {
    const ids: string[] = [];
    for (const row of resultRows) {
      if (row.divergent === true || row.category || row.reason) {
        if (row.id) ids.push(String(row.id));
      }
      if (row.feature_a) ids.push(String(row.feature_a));
      if (row.feature_b) ids.push(String(row.feature_b));
    }
    return ids;
  });

  let messages = $derived($chatHistories[$prefs.city] ?? []);
  let sectorLabel = $derived(SECTORS.find((s) => s.id === $prefs.sector)?.label ?? '');
  let hasProjectData = $derived(
    Boolean($activeCity.items.length || $activeGuidance.parameters.length || $activeCity.documentText?.trim())
  );

  let filteredTools = $derived(
    selectedCategory === 'all'
      ? $janusAiTools
      : $janusAiTools.filter((t) => t.category === selectedCategory)
  );

  const GEO_PROMPTS = [
    'Quais etapas e ferramentas devo usar para auditar áreas de lotes com divergência?',
    'Resuma as tolerâncias e critérios cadastrais deste projeto.',
    'Como identificar sobreposições e geometrias inválidas antes da exportação?'
  ];

  async function scrollBottom() {
    await tick();
    if (transcriptEl) transcriptEl.scrollTop = transcriptEl.scrollHeight;
  }

  function clearConversation() {
    if ($aiBusy) return;
    Sound.play('clear');
    reactMascot('happy');
    runByMsgIndex = {};
    chatHistories.update((map) => ({ ...map, [$prefs.city]: [] }));
  }

  async function handleConfirm(confirmationId: string, approved: boolean) {
    try {
      await tauriService.janusAiConfirmAction(confirmationId, approved);
      appendJanusAiLog(
        approved ? 'success' : 'warn',
        approved ? `Ação ${confirmationId} aprovada pelo usuário.` : `Ação ${confirmationId} recusada pelo usuário.`
      );
    } catch (e) {
      appendJanusAiLog('error', String(e));
    }
  }

  async function handleSend(overrideText?: string) {
    if ($aiBusy) return;
    if (!$connectedAgent) {
      openSettings('agent');
      return;
    }
    const text = (overrideText ?? question).trim();
    if (!text) return;

    const cityId = $prefs.city;
    const prevList = $chatHistories[cityId] ?? [];
    const reference = includeContext
      ? buildOperationalContext({
          city: $activeCity,
          projectDisplayName: projectLabel($activeCity.name),
          guidance: $activeGuidance,
          sector: $prefs.sector,
          question: text
        })
      : undefined;

    question = '';
    aiBusy.set(true);
    setMascotActivity('thinking', 'send');
    const useOrchestrator = tauriService.isNative && $janusAiStatus.sidecar.running;
    appendJanusAiLog(
      'info',
      useOrchestrator
        ? `Enviando solicitação ao orquestrador JanusAI (${$connectedAgent.provider} · ${$connectedAgent.model})…`
        : `Serviço Python parado — consultando ${$connectedAgent.provider} · ${$connectedAgent.model} diretamente.`
    );
    chatHistories.update((map) => ({
      ...map,
      [cityId]: [...(map[cityId] ?? []), { role: 'user', text }]
    }));
    await scrollBottom();

    try {
      if (useOrchestrator) {
        const run = await tauriService.janusAiChat(text, prevList, reference, $prefs.geminiModel);
        recordJanusAiRun(run);
        if (!run.ok) {
          throw Error(run.errors.join(' · ') || 'Falha na execução do agente.');
        }
        const nextIndex = prevList.length + 1;
        runByMsgIndex = { ...runByMsgIndex, [nextIndex]: run };
        chatHistories.update((map) => ({
          ...map,
          [cityId]: [...(map[cityId] ?? []), { role: 'assistant', text: run.answer }]
        }));
        appendJanusAiLog(
          'success',
          `Execução ${run.runId} concluída via ${run.engine} em ${run.elapsedMs} ms.`
        );
        reactMascot('respond', 'response');
      } else {
        const answer = await sendAiMessage(text, prevList, reference, $prefs.geminiModel);
        chatHistories.update((map) => ({
          ...map,
          [cityId]: [...(map[cityId] ?? []), { role: 'assistant', text: answer }]
        }));
        appendJanusAiLog('success', 'Resposta recebida do provedor LLM.');
        reactMascot('respond', 'response');
      }
    } catch (e) {
      const msg = String(e);
      chatHistories.update((map) => ({
        ...map,
        [cityId]: [...(map[cityId] ?? []), { role: 'error', text: msg }]
      }));
      appendJanusAiLog('error', msg);
      reactMascot('glitch', 'glitch');
    } finally {
      aiBusy.set(false);
      setMascotActivity($chatOpen ? 'listening' : 'idle');
      await scrollBottom();
      document.getElementById('janus-ai-question')?.focus();
    }
  }

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      void handleSend();
    }
  }

  function handleSavePluginConfig() {
    onSaveConfig({
      permissionProfile: draftProfile,
      pythonPath: draftPythonPath,
      qgisPath: draftQgisPath,
      timeoutSeconds: Number(draftTimeout) || 60,
      autoStartSidecar: $janusAiStatus.config.autoStartSidecar
    });
  }

  function profileLabel(profile: string) {
    if (profile === 'export_safe') return 'Exportação segura';
    if (profile === 'write_guarded') return 'Escrita assistida';
    return 'Somente leitura';
  }
</script>

<section id="janus-ai-hub" class="janus-ai-hub" aria-label="Central de agentes JanusAI">
  <!-- Top control bar -->
  <header class="hub-header">
    <div class="hub-header-left">
      <Button
        id="close-chat"
        variant="secondary"
        style="width:auto;padding:6px 11px;"
        aria-label={$radialShown ? 'Voltar ao menu circular' : 'Voltar ao painel'}
        onclick={() => void closeChat()}
      >
        {$radialShown ? '← Menu' : '← Painel'}
      </Button>
      <div class="hub-title-wrap">
        <strong>JanusAI</strong>
        <span>Central geoespacial · {profileLabel($janusAiStatus.config.permissionProfile)}</span>
      </div>
    </div>

    <div class="hub-status-strip">
      <button
        type="button"
        class={['hub-pill', $connectedAgent ? 'ok' : 'warn']}
        title="Configurar provedor e modelo LLM"
        onclick={() => openSettings('agent')}
      >
        <i aria-hidden="true"></i>
        <span>{$connectedAgent ? agentLabel($connectedAgent) : 'Conectar LLM'}</span>
      </button>

      <button
        type="button"
        class={['hub-pill', $janusAiStatus.sidecar.running ? 'ok' : 'neutral']}
        title={$janusAiStatus.sidecar.statusMessage}
        onclick={() => (activeTab = 'execution')}
      >
        <i aria-hidden="true"></i>
        <span>
          {$janusAiStatus.sidecar.running
            ? `Python :${$janusAiStatus.sidecar.port}`
            : 'Serviço parado'}
        </span>
      </button>

      {#if !$radialShown}
        <Button
          variant="secondary"
          style="width:auto;padding:5px 9px;font-size:10.5px;"
          title="Alternar tela expandida para visualização multipainel"
          onclick={() => void toggleMaximize()}
        >
          Expandir
        </Button>
      {/if}
    </div>
  </header>

  <!-- Navigation tabs (used on compact/narrow screens and for switching secondary panes) -->
  <div class="hub-tabs" role="tablist" aria-label="Painéis do JanusAI">
    {#each [
      ['chat', 'Conversa'],
      ['tools', `Ferramentas (${$janusAiTools.length})`],
      ['project', 'Projeto & QGIS'],
      ['execution', `Execução (${$janusAiLogs.length})`],
      ['results', 'Resultados']
    ] as [id, label] (id)}
      <button
        type="button"
        role="tab"
        class={['hub-tab', activeTab === id && 'active']}
        aria-selected={activeTab === id}
        onclick={() => (activeTab = id as HubTab)}
      >
        {label}
      </button>
    {/each}
  </div>

  <!-- Responsive Workspace Body -->
  <div class="hub-body">
    <!-- Panel A: Conversation (always visible on wide screens, or when activeTab === 'chat') -->
    <div class={['hub-pane hub-pane-chat', activeTab === 'chat' && 'mobile-visible']}>
      <div class="pane-subheader">
        <div>
          <strong>Conversa com o agente</strong>
          <small>
            {#if hasProjectData && includeContext}
              Projeto: {projectLabel($activeCity.name)} · {$activeCity.items.length} divergência(s){sectorLabel ? ` · ${sectorLabel}` : ''}
            {:else}
              Modo conversa geoespacial · permissões controladas
            {/if}
          </small>
        </div>
        <Button
          variant="ghost"
          style="width:auto;padding:5px 9px;font-size:10.5px;"
          disabled={$aiBusy || !messages.length}
          onclick={clearConversation}
        >
          Limpar
        </Button>
      </div>

      <div bind:this={transcriptEl} class="hub-transcript" role="log" aria-label="Conversa JanusAI" aria-live="polite">
        {#if !messages.length}
          <div class="hub-empty-chat">
            <h3>Ambiente geoespacial JanusAI</h3>
            <p class="small">
              Solicite análises em linguagem natural. A orquestração de ferramentas via GeoAgent será acoplada ao serviço Python na Fase 3, mantendo validação de parâmetros e confirmação antes de qualquer alteração.
            </p>
            {#if $connectedAgent}
              <div class="hub-prompts">
                {#each GEO_PROMPTS as prompt (prompt)}
                  <button type="button" class="hub-prompt-chip" onclick={() => void handleSend(prompt)}>
                    {prompt}
                  </button>
                {/each}
              </div>
            {:else}
              <Button variant="primary" style="width:auto;margin-top:8px;" onclick={() => openSettings('agent')}>
                Configurar provedor LLM (Gemini / outro)
              </Button>
            {/if}
          </div>
        {/if}

        {#each messages as msg, i (i)}
          <div class={`chat-message chat-message-${msg.role} animate-fade-up`}>
            <span class="chat-author">
              {msg.role === 'user' ? 'Você' : msg.role === 'error' ? 'Erro na consulta' : 'JanusAI'}
              {#if runByMsgIndex[i]}
                · {runByMsgIndex[i].engine === 'geoagent-strands' ? 'GeoAgent' : 'LLM direto'} ({runByMsgIndex[i].elapsedMs} ms)
              {/if}
            </span>
            {#if runByMsgIndex[i]}
              <div class="run-meta-box">
                <small><strong>Interpretação:</strong> {runByMsgIndex[i].interpretation}</small>
                {#if runByMsgIndex[i].plannedTools.length > 0}
                  <div class="run-tools-row">
                    {#each runByMsgIndex[i].plannedTools as t (t)}
                      <code>{t}</code>
                    {/each}
                  </div>
                {/if}
                {#if runByMsgIndex[i].warnings.length > 0}
                  <small class="run-warn">{runByMsgIndex[i].warnings.join(' ')}</small>
                {/if}
              </div>
            {/if}
            <p>{msg.text}</p>
          </div>
        {/each}

        {#if $aiBusy}
          <Loading label="JanusAI está processando sua solicitação" />
        {/if}
      </div>

      <div class="chat-compose">
        <label class="field-label" style="margin:0" for="janus-ai-question">SOLICITAÇÃO GEOESPACIAL</label>
        <textarea
          id="janus-ai-question"
          rows="2"
          maxlength="10000"
          placeholder="Ex.: Analise a camada de lotes e identifique possíveis sobreposições…"
          bind:value={question}
          onkeydown={handleKeydown}
        ></textarea>
        <div class="chat-compose-actions">
          <label class="chat-context" style="margin:0;">
            <input type="checkbox" bind:checked={includeContext} />
            Incluir projeto ativo
          </label>
          <Button
            id="ask-ai"
            variant="primary"
            style="width:auto;padding:7px 14px;"
            disabled={!$connectedAgent || $aiBusy}
            onclick={() => void handleSend()}
          >
            Enviar ↑
          </Button>
        </div>
      </div>
    </div>

    <!-- Secondary Workbench Column (Panels B, C, D, E) -->
    <div class={['hub-pane hub-pane-side', activeTab !== 'chat' && 'mobile-visible']}>
      <!-- Desktop switcher for right-hand workbench panels -->
      <div class="side-subtabs" role="tablist" aria-label="Painéis auxiliares">
        {#each [
          ['tools', 'Ferramentas'],
          ['project', 'Projeto & QGIS'],
          ['execution', 'Execução'],
          ['results', 'Resultados']
        ] as [id, label] (id)}
          <button
            type="button"
            role="tab"
            class={['side-subtab', (activeTab === 'chat' ? id === 'project' : activeTab === id) && 'active']}
            onclick={() => (activeTab = id as HubTab)}
          >
            {label}
          </button>
        {/each}
      </div>

      <div class="side-scroll">
        <!-- Panel B: Tools Catalog -->
        {#if activeTab === 'tools'}
          <div class="category-chips" aria-label="Categorias de ferramentas">
            <button
              type="button"
              class={['cat-chip', selectedCategory === 'all' && 'active']}
              onclick={() => (selectedCategory = 'all')}
            >
              Todas ({$janusAiTools.length})
            </button>
            {#each TOOL_CATEGORIES as cat (cat.id)}
              <button
                type="button"
                class={['cat-chip', selectedCategory === cat.id && 'active']}
                title={cat.description}
                onclick={() => (selectedCategory = cat.id)}
              >
                {cat.label}
              </button>
            {/each}
          </div>

          {#if !$janusAiStatus.sidecar.running}
            <Card
              title="Serviço Python não iniciado"
              description="Inicie o serviço local do JanusAI para consultar o catálogo real de ferramentas registradas."
            >
              <Button
                variant="primary"
                style="width:auto;"
                disabled={$janusAiStatus.busy}
                onclick={() => onServiceAction('start')}
              >
                Iniciar serviço Python
              </Button>
            </Card>
          {:else if filteredTools.length === 0}
            <p class="small">Nenhuma ferramenta nesta categoria.</p>
          {:else}
            {#if pendingExportConfirm}
              <div class="confirm-box" style="margin-bottom:8px;">
                <p class="small" style="margin:0 0 6px;">
                  <strong>Confirmar exportação:</strong> um novo arquivo será criado em <code>dados/plugins/janus-ai/exports/</code> sem alterar arquivos originais.
                </p>
                <div style="display:flex;gap:6px;">
                  <Button variant="primary" style="width:auto;padding:5px 10px;" onclick={() => void executeTool('export_results', true)}>
                    Confirmar exportação
                  </Button>
                  <Button variant="ghost" style="width:auto;padding:5px 10px;" onclick={() => (pendingExportConfirm = false)}>
                    Cancelar
                  </Button>
                </div>
              </div>
            {/if}

            <div class="tools-grid">
              {#each filteredTools as tool (tool.name)}
                <article class="tool-card">
                  <div class="tool-card-top">
                    <strong>{tool.title}</strong>
                    <span class={['tool-badge', tool.requires_confirmation ? 'confirm' : 'readonly']}>
                      {tool.requires_confirmation ? 'Requer confirmação' : 'Somente leitura'}
                    </span>
                  </div>
                  <p class="small" style="margin:4px 0 6px;">{tool.description}</p>
                  <div class="tool-card-meta">
                    <code>{tool.name}</code>
                    <div style="display:flex;align-items:center;gap:6px;">
                      <span class="tool-status-tag">
                        {tool.implemented ? 'Disponível' : 'Prevista'}
                      </span>
                      {#if tool.implemented}
                        <Button
                          variant="secondary"
                          style="width:auto;padding:3px 8px;font-size:10px;"
                          disabled={toolBusy}
                          onclick={() => void executeTool(tool.name, false)}
                        >
                          Executar
                        </Button>
                      {/if}
                    </div>
                  </div>
                </article>
              {/each}
            </div>
          {/if}

        <!-- Panel C: Project & QGIS Context (also default desktop right-pane when activeTab === 'chat') -->
        {:else if activeTab === 'project' || activeTab === 'chat'}
          <Card title="Diagnóstico do ambiente e ponte QGIS">
            <dl class="meta-list">
              <div>
                <dt>Projeto Janus ativo</dt>
                <dd>{projectLabel($activeCity.name)}</dd>
              </div>
              <div>
                <dt>Modo de operação atual</dt>
                <dd>
                  {$janusAiQgisStatus?.bridgeConnected
                    ? 'Conectado ao QGIS (qgis_bridge)'
                    : 'Modo independente (arquivos locais)'}
                </dd>
              </div>
              <div>
                <dt>Serviço Python</dt>
                <dd>
                  {$janusAiStatus.sidecar.running
                    ? `Ativo (127.0.0.1:${$janusAiStatus.sidecar.port})`
                    : 'Parado'}
                </dd>
              </div>
              <div>
                <dt>Versão do Python</dt>
                <dd>
                  {$janusAiStatus.environment.pythonDetected
                    ? `${$janusAiStatus.environment.pythonVersion} ${$janusAiStatus.environment.pythonCompatible ? '(compatível)' : '(atenção: fora de 3.11–3.13)'}`
                    : 'Não detectado'}
                </dd>
              </div>
              <div>
                <dt>GeoAgent</dt>
                <dd>{libDiagLabel('geoagent')}</dd>
              </div>
              <div>
                <dt>Shapely / GEOS</dt>
                <dd>{libDiagLabel('shapely')}</dd>
              </div>
              <div>
                <dt>GeoPandas</dt>
                <dd>{libDiagLabel('geopandas')}</dd>
              </div>
              <div>
                <dt>PyOGRIO</dt>
                <dd>{libDiagLabel('pyogrio')}</dd>
              </div>
              <div>
                <dt>Instalação do QGIS</dt>
                <dd>
                  {$janusAiQgisStatus?.installed
                    ? `${$janusAiQgisStatus.version} (${$janusAiQgisStatus.qgisPath})${$janusAiQgisStatus.installations.length > 1 ? ` · +${$janusAiQgisStatus.installations.length - 1} outra(s)` : ''}`
                    : 'Não detectada'}
                </dd>
              </div>
              <div>
                <dt>Perfil QGIS ativo</dt>
                <dd>{$janusAiQgisStatus?.activeProfile || '—'}</dd>
              </div>
              <div>
                <dt>Diretório de plugins</dt>
                <dd style="word-break:break-all;">{$janusAiQgisStatus?.pluginsDir || '—'}</dd>
              </div>
              <div>
                <dt>Instalação do complemento</dt>
                <dd>
                  {#if !$janusAiQgisStatus}
                    Verificando…
                  {:else if $janusAiQgisStatus.bridgeInstalled}
                    Instalado e verificado ({$janusAiQgisStatus.discovery.installedPath})
                  {:else}
                    Não instalado ({$janusAiQgisStatus.discovery.code})
                  {/if}
                </dd>
              </div>
              <div>
                <dt>Descoberta do complemento</dt>
                <dd>{$janusAiQgisStatus ? $janusAiQgisStatus.discovery.message : '—'}</dd>
              </div>
              <div>
                <dt>Estado da ponte QGIS</dt>
                <dd>{bridgeStateLabel($janusAiQgisStatus?.bridgeState)}</dd>
              </div>
              {#if $janusAiQgisStatus?.bridgeConnected}
                <div>
                  <dt>Projeto QGIS</dt>
                  <dd>{$janusAiQgisStatus.projectTitle || $janusAiQgisStatus.projectPath || 'Projeto sem título'} ({$janusAiQgisStatus.layerCount} camadas)</dd>
                </div>
              {/if}
              <div>
                <dt>Permissão ativa</dt>
                <dd>{profileLabel($janusAiStatus.config.permissionProfile)}</dd>
              </div>
            </dl>

            {#if $janusAiStatus.environment.pythonWarning}
              <div class="confirm-box" style="margin-top:8px;">
                <p class="small" style="margin:0 0 6px;">{$janusAiStatus.environment.pythonWarning}</p>
                {#if $janusAiStatus.environment.python312Detected}
                  <Button
                    variant="secondary"
                    style="width:auto;padding:4px 9px;font-size:10px;"
                    onclick={() => {
                      draftPythonPath = $janusAiStatus.environment.python312Path;
                      appendJanusAiLog('info', `Caminho Python 3.12 preenchido (${draftPythonPath}). Salve as configurações se desejar alternar.`);
                    }}
                  >
                    Usar Python 3.12 detectado
                  </Button>
                {/if}
              </div>
            {/if}

            {#if $janusAiQgisStatus && $janusAiQgisStatus.profiles.length > 1}
              <label class="field-label" for="qgis-profile-select">PERFIL DE USUÁRIO DO QGIS</label>
              <select
                id="qgis-profile-select"
                bind:value={selectedQgisProfile}
                onchange={() => void refreshQgisStatus(true, selectedQgisProfile)}
              >
                {#each $janusAiQgisStatus.profiles as prof (prof.name)}
                  <option value={prof.name}>
                    {prof.name}{prof.isActive ? ' (ativo no profiles.ini)' : ''}{prof.pluginInstalled ? ' · ponte instalada' : ''}
                  </option>
                {/each}
              </select>
            {/if}

            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">
              <Button variant="secondary" style="width:auto;" disabled={qgisBusy} onclick={() => void refreshQgisStatus(true)}>
                Verificar status QGIS
              </Button>
              {#if !$janusAiQgisStatus?.bridgeInstalled || !$janusAiQgisStatus.discovery.ok}
                <Button variant="primary" style="width:auto;" disabled={qgisBusy} onclick={() => void installQgisBridge()}>
                  Instalar ponte QGIS
                </Button>
              {:else}
                <Button variant="ghost" style="width:auto;" disabled={qgisBusy} onclick={() => void installQgisBridge()}>
                  Verificar / atualizar ponte
                </Button>
              {/if}
            </div>
          </Card>

          <Card title="Fonte de dados para análise" description="Informe um arquivo vetorial local (modo independente) ou o nome de uma camada aberta no QGIS.">
            <label class="field-label" style="margin-top:0;" for="geo-source-path">ARQUIVO VETORIAL (.geojson, .gpkg, .shp)</label>
            <input
              id="geo-source-path"
              maxlength="500"
              placeholder="Ex.: C:\Projetos\lotes.geojson"
              bind:value={sourcePath}
            />
            <label class="field-label" for="geo-layer-name">CAMADA DO QGIS CONECTADO (OPCIONAL)</label>
            <input
              id="geo-layer-name"
              maxlength="160"
              placeholder="Ex.: lotes_urbanos"
              bind:value={qgisLayerName}
            />
            <div style="display:grid;grid-template-columns:1.5fr 0.7fr;gap:8px;margin-top:4px;">
              <div>
                <label class="field-label" style="margin-top:0;" for="geo-table-path">PLANILHA CADASTRAL (.csv, OPCIONAL)</label>
                <input
                  id="geo-table-path"
                  maxlength="500"
                  placeholder="Ex.: C:\Projetos\cadastro.csv"
                  bind:value={tablePath}
                />
              </div>
              <div>
                <label class="field-label" style="margin-top:0;" for="geo-tolerance">TOLERÂNCIA (%)</label>
                <input id="geo-tolerance" type="number" min="0" max="100" step="0.5" bind:value={tolerancePct} />
              </div>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">
              <Button
                variant="secondary"
                style="width:auto;"
                disabled={toolBusy || (!$janusAiStatus.sidecar.running)}
                onclick={() => void loadMapPreview()}
              >
                Carregar mapa da camada
              </Button>
              <Button
                variant="primary"
                style="width:auto;"
                disabled={toolBusy || (!$janusAiStatus.sidecar.running)}
                onclick={() => void executeTool('build_divergence_table', false)}
              >
                Auditar divergências
              </Button>
            </div>
          </Card>

          <Card
            title="Ambiente Python isolado"
            description="O serviço do JanusAI roda em processo separado fora do WebView e sem depender do Python do QGIS."
          >
            <dl class="meta-list">
              <div>
                <dt>Python 3.11+</dt>
                <dd>
                  {$janusAiStatus.environment.pythonDetected
                    ? `${$janusAiStatus.environment.pythonVersion} (${$janusAiStatus.environment.pythonPath})`
                    : 'Não detectado'}
                </dd>
              </div>
              <div>
                <dt>Ambiente virtual (venv)</dt>
                <dd>{$janusAiStatus.environment.venvReady ? 'Pronto (isolado)' : 'Ainda não criado'}</dd>
              </div>
              <div>
                <dt>Gerenciador uv</dt>
                <dd>{$janusAiStatus.environment.uvAvailable ? 'Disponível' : 'Indisponível (usará python -m venv)'}</dd>
              </div>
            </dl>
            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">
              <Button
                variant="secondary"
                style="width:auto;"
                disabled={$janusAiStatus.busy}
                onclick={onSetupVenv}
              >
                {$janusAiStatus.environment.venvReady ? 'Recriar venv' : 'Criar venv isolado'}
              </Button>
              <Button
                variant="secondary"
                style="width:auto;"
                disabled={$janusAiStatus.busy || !$janusAiStatus.environment.venvReady}
                onclick={onInstallDeps}
              >
                Instalar GeoAgent
              </Button>
              {#if !$janusAiStatus.sidecar.running}
                <Button
                  variant="primary"
                  style="width:auto;"
                  disabled={$janusAiStatus.busy}
                  onclick={() => onServiceAction('start')}
                >
                  Iniciar serviço
                </Button>
              {:else}
                <Button
                  variant="secondary"
                  style="width:auto;"
                  disabled={$janusAiStatus.busy}
                  onclick={() => onServiceAction('ping')}
                >
                  Verificar saúde
                </Button>
                <Button
                  variant="ghost"
                  style="width:auto;"
                  disabled={$janusAiStatus.busy}
                  onclick={() => onServiceAction('stop')}
                >
                  Parar serviço
                </Button>
              {/if}
            </div>
          </Card>

          <Card title="Configurações isoladas do plugin">
            <label class="field-label" for="janus-ai-profile">PERFIL DE PERMISSÃO</label>
            <select id="janus-ai-profile" bind:value={draftProfile}>
              <option value="read_only">Somente leitura (padrão seguro)</option>
              <option value="export_safe">Exportação segura (com confirmação)</option>
              <option value="write_guarded">Escrita assistida (com prévia e confirmação)</option>
            </select>

            <label class="field-label" for="janus-ai-python">EXECUTÁVEL PYTHON (OPCIONAL)</label>
            <input
              id="janus-ai-python"
              maxlength="500"
              placeholder="Automático (usa venv isolado ou Python 3.11+ do sistema)"
              bind:value={draftPythonPath}
            />

            <label class="field-label" for="janus-ai-qgis">PASTA DO QGIS (OPCIONAL)</label>
            <input
              id="janus-ai-qgis"
              maxlength="500"
              placeholder="Detecção automática na Fase 4"
              bind:value={draftQgisPath}
            />

            <label class="field-label" for="janus-ai-timeout">LIMITE POR OPERAÇÃO (SEGUNDOS)</label>
            <input
              id="janus-ai-timeout"
              type="number"
              min="10"
              max="300"
              bind:value={draftTimeout}
            />

            <div style="margin-top:10px;">
              <Button
                variant="primary"
                style="width:auto;"
                disabled={$janusAiStatus.busy}
                onclick={handleSavePluginConfig}
              >
                Salvar configurações do JanusAI
              </Button>
            </div>
          </Card>

        <!-- Panel D: Execution & Logs -->
        {:else if activeTab === 'execution'}
          {#if $janusAiLastRun}
            <Card title={`Última operação · ${$janusAiLastRun.runId}`}>
              <p class="small" style="margin:0 0 6px;">{$janusAiLastRun.interpretation}</p>
              <ul class="step-list">
                {#each $janusAiLastRun.steps as step (step.id)}
                  <li class={`step-item step-${step.status}`}>
                    <strong>{step.title}</strong>
                    {#if step.detail}
                      <span>{step.detail}</span>
                    {/if}
                  </li>
                {/each}
              </ul>
              {#if $janusAiLastRun.pendingConfirmations.length > 0}
                <div class="confirm-box">
                  {#each $janusAiLastRun.pendingConfirmations as conf (conf.confirmationId)}
                    <p class="small" style="margin:0 0 6px;">
                      <strong>Confirmação obrigatória:</strong> <code>{conf.toolName}</code> — {conf.description}
                    </p>
                    <div style="display:flex;gap:6px;">
                      <Button variant="primary" style="width:auto;padding:5px 10px;" onclick={() => void handleConfirm(conf.confirmationId, true)}>
                        Aprovar ação
                      </Button>
                      <Button variant="ghost" style="width:auto;padding:5px 10px;" onclick={() => void handleConfirm(conf.confirmationId, false)}>
                        Recusar
                      </Button>
                    </div>
                  {/each}
                </div>
              {/if}
              {#if $janusAiRunHistory.length > 1}
                <p class="small" style="margin:6px 0 0;">Histórico desta sessão: {$janusAiRunHistory.length} operação(ões).</p>
              {/if}
            </Card>
          {/if}

          <Card title="Serviço local (Sidecar Python)">
            <dl class="meta-list">
              <div>
                <dt>Estado</dt>
                <dd>{$janusAiStatus.sidecar.running ? 'Em execução' : 'Parado'}</dd>
              </div>
              <div>
                <dt>Endereço</dt>
                <dd>
                  {$janusAiStatus.sidecar.port
                    ? `127.0.0.1:${$janusAiStatus.sidecar.port} (autenticado)`
                    : '—'}
                </dd>
              </div>
              <div>
                <dt>PID</dt>
                <dd>{$janusAiStatus.sidecar.pid ?? '—'}</dd>
              </div>
              <div>
                <dt>Pacote GeoAgent</dt>
                <dd>
                  {$janusAiStatus.sidecar.running
                    ? $janusAiStatus.sidecar.geoagentAvailable
                      ? 'Instalado no ambiente Python'
                      : 'Ainda não instalado no venv'
                    : 'Inicie o serviço para verificar'}
                </dd>
              </div>
            </dl>
            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">
              {#if !$janusAiStatus.sidecar.running}
                <Button variant="primary" style="width:auto;" disabled={$janusAiStatus.busy} onclick={() => onServiceAction('start')}>
                  Iniciar serviço
                </Button>
              {:else}
                <Button variant="secondary" style="width:auto;" disabled={$janusAiStatus.busy} onclick={() => onServiceAction('ping')}>
                  Ping / Healthcheck
                </Button>
                <Button variant="ghost" style="width:auto;" disabled={$janusAiStatus.busy} onclick={() => onServiceAction('stop')}>
                  Parar serviço
                </Button>
              {/if}
            </div>
          </Card>

          {#if resultFeatureErrors.length > 0}
            <Card title={`Erros isolados por feição (${resultFeatureErrors.length})`}>
              <p class="small" style="margin:0 0 6px;">
                Ferramenta: <code>{String($janusAiLastToolResult?.tool || 'desconhecida')}</code> ·
                Status: <strong>{resultIsPartial ? 'Auditoria parcial (feições com erro isoladas)' : 'Completa'}</strong>
              </p>
              <ul class="log-list">
                {#each resultFeatureErrors as ferr, fi (fi)}
                  <li class="log-item log-error">
                    <time>{String(ferr.id ?? '?')}</time>
                    <span>
                      <strong>{String(ferr.tool || $janusAiLastToolResult?.tool || 'tool')}</strong>
                      [{String(ferr.error_type || 'erro')}] — {String(ferr.message || '')}
                    </span>
                  </li>
                {/each}
              </ul>
            </Card>
          {/if}

          <Card title="Registro de execução">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
              <span class="small" style="margin:0;">Eventos reais desta sessão</span>
              <Button
                variant="ghost"
                style="width:auto;padding:4px 8px;font-size:10px;"
                disabled={!$janusAiLogs.length}
                onclick={clearJanusAiLogs}
              >
                Limpar logs
              </Button>
            </div>
            {#if !$janusAiLogs.length}
              <p class="small" style="margin:0;">Nenhum evento registrado ainda.</p>
            {:else}
              <ul class="log-list">
                {#each $janusAiLogs as entry (entry.id)}
                  <li class={`log-item log-${entry.level}`}>
                    <time>{entry.timestamp}</time>
                    <span>{entry.message}</span>
                  </li>
                {/each}
              </ul>
            {/if}
          </Card>

          <Card title="Histórico auditável (operations.jsonl)">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
              <span class="small" style="margin:0;">Trilha persistente sanitizada (sem chaves de API)</span>
              <Button
                variant="secondary"
                style="width:auto;padding:4px 8px;font-size:10px;"
                disabled={!$janusAiStatus.sidecar.running}
                onclick={() => void refreshAuditHistory()}
              >
                Atualizar
              </Button>
            </div>
            {#if !auditEntries.length}
              <p class="small" style="margin:0;">Nenhum registro carregado do histórico persistente.</p>
            {:else}
              <ul class="log-list">
                {#each auditEntries as item, ai (ai)}
                  <li class={`log-item ${item.ok ? 'log-success' : 'log-error'}`}>
                    <time>{item.timestamp.slice(11, 19)}</time>
                    <span><strong>{item.name}</strong> · {item.summary}</span>
                  </li>
                {/each}
              </ul>
            {/if}
          </Card>

        <!-- Panel E: Results -->
        {:else if activeTab === 'results'}
          {#if mapPreview}
            <GeoMapPreview
              preview={mapPreview}
              highlightedIds={divergentIds}
              selectedId={selectedFeatureId}
              onSelectFeature={(f) => (selectedFeatureId = f.id)}
            />
          {/if}

          {#if !$janusAiLastToolResult}
            <Card
              title="Resultados e tabelas de divergências"
              description="Execute uma ferramenta geoespacial ou clique em 'Auditar divergências' para inspecionar áreas, geometrias inválidas, sobreposições e divergências cadastrais."
            >
              <p class="small" style="margin:0;">
                Nenhuma operação geoespacial executada nesta sessão.
              </p>
            </Card>
          {:else}
            {@const cols = resultRows.length > 0 && typeof resultRows[0] === 'object' && resultRows[0] ? Object.keys(resultRows[0]) : []}
            <Card title={`Resultado · ${String($janusAiLastToolResult.tool || 'ferramenta')}`}>
              {#if resultIsPartial}
                <div class="confirm-box" style="margin-bottom:8px;">
                  <p class="small" style="margin:0;">
                    <strong>Auditoria parcial:</strong>
                    {String($janusAiLastToolResult.processed_count ?? resultRows.length)} feição(ões) processada(s) e
                    <strong>{resultFeatureErrors.length}</strong> com erro geométrico isolado.
                    As geometrias originais não foram alteradas. Consulte os detalhes abaixo ou na aba <strong>Execução</strong>.
                  </p>
                </div>
              {:else if $janusAiLastToolResult.is_complete === true}
                <p class="small" style="margin:0 0 6px;">
                  <strong>Auditoria completa:</strong> todas as {String($janusAiLastToolResult.total_features ?? resultRows.length)} feições foram avaliadas sem erro de leitura.
                </p>
              {/if}

              <div class="results-toolbar">
                <input
                  type="search"
                  placeholder="Filtrar registros…"
                  aria-label="Filtrar resultados"
                  bind:value={resultQuery}
                />
                <label class="chat-context" style="margin:0;white-space:nowrap;">
                  <input type="checkbox" bind:checked={onlyDivergent} />
                  Somente divergências
                </label>
              </div>

              {#if resultRows.length > 0}
                <div class="results-export-bar">
                  <span class="small" style="margin:0;">
                    {filteredResultRows.length} de {resultRows.length} registro(s)
                  </span>
                  <div style="display:flex;gap:6px;align-items:center;">
                    <select aria-label="Formato de exportação" bind:value={exportFormat} style="width:auto;padding:4px 8px;font-size:10px;">
                      <option value="csv">CSV (.csv)</option>
                      <option value="md">Relatório (.md)</option>
                      <option value="geojson">GeoJSON (.geojson)</option>
                      <option value="json">JSON (.json)</option>
                      <option value="gpkg">GeoPackage (.gpkg)</option>
                    </select>
                    <Button
                      variant="secondary"
                      style="width:auto;padding:4px 9px;font-size:10px;"
                      disabled={toolBusy}
                      onclick={() => void executeTool('export_results', false)}
                    >
                      Exportar
                    </Button>
                  </div>
                </div>
              {/if}

              {#if pendingExportConfirm}
                <div class="confirm-box" style="margin-bottom:8px;">
                  <p class="small" style="margin:0 0 6px;">
                    <strong>Confirmar exportação ({exportFormat.toUpperCase()}):</strong> um novo arquivo será salvo em <code>dados/plugins/janus-ai/exports/</code> sem alterar arquivos originais.
                  </p>
                  <div style="display:flex;gap:6px;">
                    <Button variant="primary" style="width:auto;padding:5px 10px;" onclick={() => void executeTool('export_results', true)}>
                      Confirmar exportação
                    </Button>
                    <Button variant="ghost" style="width:auto;padding:5px 10px;" onclick={() => (pendingExportConfirm = false)}>
                      Cancelar
                    </Button>
                  </div>
                </div>
              {/if}

              {#if filteredResultRows.length > 0 && cols.length > 0}
                <div class="results-table-wrap">
                  <table class="results-table">
                    <thead>
                      <tr>
                        {#each cols as col (col)}
                          <th>{col}</th>
                        {/each}
                      </tr>
                    </thead>
                    <tbody>
                      {#each filteredResultRows.slice(0, 100) as row, ri (ri)}
                        {@const rowId = String(row.id ?? row.feature_a ?? '')}
                        <tr
                          class={[rowId && rowId === selectedFeatureId && 'selected-row']}
                          onclick={() => {
                            if (rowId) selectedFeatureId = rowId;
                          }}
                        >
                          {#each cols as col (col)}
                            <td>{row[col] ?? '—'}</td>
                          {/each}
                        </tr>
                      {/each}
                    </tbody>
                  </table>
                </div>
              {:else}
                <pre class="results-json">{JSON.stringify($janusAiLastToolResult, null, 2)}</pre>
              {/if}
            </Card>
          {/if}
        {/if}
      </div>
    </div>
  </div>

  <footer class="hub-footer">
    <span>JanusAI · Plugin oficial ({$janusAiStatus.descriptor?.kind || 'agent.geospatial'})</span>
    <span>Janus {APP_VERSION}</span>
  </footer>
</section>

<style>
  .janus-ai-hub {
    display: flex;
    flex: 1;
    min-height: 0;
    flex-direction: column;
    padding: 8px 14px 10px;
    gap: 8px;
  }

  .hub-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
    padding-bottom: 8px;
    border-bottom: 1px solid var(--border-subtle);
    flex-shrink: 0;
  }

  .hub-header-left {
    display: flex;
    align-items: center;
    gap: 9px;
    min-width: 0;
  }

  .hub-title-wrap {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .hub-title-wrap strong {
    font-size: 14px;
    color: var(--ink-primary);
    line-height: 1.2;
  }

  .hub-title-wrap span {
    font-size: 10px;
    color: var(--ink-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .hub-status-strip {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .hub-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 8px;
    border-radius: var(--radius-pill);
    border: 1px solid var(--border-control);
    background: var(--surface-card);
    color: var(--ink-primary);
    font-size: 10px;
    font-weight: 600;
  }

  .hub-pill i {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--ink-muted);
  }

  .hub-pill.ok i {
    background: var(--success);
  }

  .hub-pill.warn i {
    background: var(--danger);
  }

  .hub-tabs {
    display: flex;
    gap: 4px;
    overflow-x: auto;
    flex-shrink: 0;
    padding-bottom: 2px;
  }

  .hub-tab,
  .side-subtab {
    padding: 6px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid transparent;
    background: var(--surface-card);
    color: var(--ink-secondary);
    font-size: 10.5px;
    font-weight: 600;
    white-space: nowrap;
  }

  .hub-tab.active,
  .side-subtab.active {
    background: var(--accent-soft);
    border-color: var(--border-accent);
    color: var(--accent);
  }

  .hub-body {
    flex: 1;
    min-height: 0;
    display: flex;
    gap: 12px;
  }

  .hub-pane {
    display: none;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
    flex: 1;
    gap: 8px;
  }

  .hub-pane.mobile-visible {
    display: flex;
  }

  .side-subtabs {
    display: none;
    gap: 4px;
    flex-wrap: wrap;
    flex-shrink: 0;
  }

  @media (min-width: 880px) {
    .hub-tabs {
      display: none;
    }

    .hub-pane-chat {
      display: flex;
      flex: 1.15;
      border-right: 1px solid var(--border-subtle);
      padding-right: 12px;
    }

    .hub-pane-side {
      display: flex;
      flex: 1;
    }

    .side-subtabs {
      display: flex;
    }
  }

  .pane-subheader {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-shrink: 0;
  }

  .pane-subheader strong {
    display: block;
    font-size: 12px;
    color: var(--ink-primary);
  }

  .pane-subheader small {
    display: block;
    font-size: 10px;
    color: var(--ink-muted);
  }

  .hub-transcript {
    flex: 1;
    min-height: 120px;
    overflow-y: auto;
    padding: 4px 2px;
  }

  .hub-empty-chat {
    padding: 16px 8px;
    text-align: center;
  }

  .hub-empty-chat h3 {
    margin: 0 0 6px;
    font-size: 15px;
    color: var(--accent);
  }

  .hub-prompts {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-top: 10px;
  }

  .hub-prompt-chip {
    text-align: left;
    padding: 7px 10px;
    border-radius: var(--radius-sm);
    background: var(--surface-card);
    border: 1px solid var(--border-control);
    color: var(--accent);
    font-size: 10.5px;
    line-height: 1.4;
  }

  .hub-prompt-chip:hover {
    background: var(--accent-soft);
    border-color: var(--accent);
  }

  .side-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding-right: 2px;
  }

  .category-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }

  .cat-chip {
    padding: 4px 8px;
    border-radius: var(--radius-pill);
    border: 1px solid var(--border-control);
    background: var(--surface-card);
    color: var(--ink-secondary);
    font-size: 10px;
    font-weight: 600;
  }

  .cat-chip.active {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-ink);
  }

  .tools-grid {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .tool-card {
    padding: 10px 11px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-card);
    background: var(--surface-card-strong);
  }

  .tool-card-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    flex-wrap: wrap;
  }

  .tool-card-top strong {
    font-size: 11.5px;
    color: var(--ink-primary);
  }

  .tool-badge {
    font-size: 9px;
    font-weight: 650;
    padding: 2px 6px;
    border-radius: var(--radius-pill);
  }

  .tool-badge.readonly {
    background: var(--accent-soft);
    color: var(--accent);
  }

  .tool-badge.confirm {
    background: var(--danger-bg);
    color: var(--danger);
  }

  .tool-card-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    font-size: 9.5px;
    color: var(--ink-muted);
  }

  .tool-status-tag {
    padding: 1px 6px;
    border-radius: var(--radius-xs);
    background: var(--surface-muted);
    color: var(--ink-secondary);
  }

  .meta-list {
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .meta-list > div {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    font-size: 10.5px;
    border-bottom: 1px solid var(--border-subtle);
    padding-bottom: 4px;
  }

  .meta-list > div:last-child {
    border-bottom: 0;
    padding-bottom: 0;
  }

  .meta-list dt {
    color: var(--ink-muted);
  }

  .meta-list dd {
    margin: 0;
    color: var(--ink-primary);
    font-weight: 600;
    text-align: right;
    overflow-wrap: anywhere;
  }

  .log-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .log-item {
    display: flex;
    gap: 7px;
    font-size: 10px;
    line-height: 1.45;
    padding: 5px 7px;
    border-radius: var(--radius-xs);
    background: var(--surface-card);
    border-left: 3px solid var(--border-control);
  }

  .log-item time {
    color: var(--ink-muted);
    flex-shrink: 0;
  }

  .log-success {
    border-left-color: var(--success);
  }

  .log-warn {
    border-left-color: var(--accent);
  }

  .log-error {
    border-left-color: var(--danger);
    background: var(--danger-bg);
  }

  .run-meta-box {
    margin: 0 0 6px;
    padding: 6px 8px;
    border-radius: var(--radius-sm);
    background: var(--surface-card);
    border: 1px solid var(--border-subtle);
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 10px;
    color: var(--ink-secondary);
  }

  .run-tools-row {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .run-tools-row code {
    font-size: 9.5px;
    padding: 1px 5px;
    border-radius: var(--radius-xs);
    background: var(--accent-soft);
    color: var(--accent);
  }

  .run-warn {
    color: var(--danger);
  }

  .step-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .step-item {
    padding: 6px 8px;
    border-radius: var(--radius-xs);
    background: var(--surface-card);
    border-left: 3px solid var(--border-control);
    font-size: 10px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .step-item strong {
    color: var(--ink-primary);
  }

  .step-item span {
    color: var(--ink-muted);
  }

  .step-done {
    border-left-color: var(--success);
  }

  .step-running {
    border-left-color: var(--accent);
  }

  .step-error,
  .step-blocked {
    border-left-color: var(--danger);
    background: var(--danger-bg);
  }

  .confirm-box {
    margin-top: 8px;
    padding: 8px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--danger);
    background: var(--danger-bg);
  }

  .results-table-wrap {
    overflow-x: auto;
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-sm);
  }

  .results-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 10px;
  }

  .results-table th,
  .results-table td {
    padding: 5px 7px;
    border-bottom: 1px solid var(--border-subtle);
    text-align: left;
    white-space: nowrap;
  }

  .results-table th {
    background: var(--surface-header);
    color: var(--accent);
    font-weight: 650;
  }

  .results-toolbar {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
    margin-bottom: 8px;
  }

  .results-toolbar input[type='search'] {
    flex: 1 1 140px;
    padding: 5px 8px;
    font-size: 10.5px;
  }

  .results-export-bar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    margin-bottom: 8px;
  }

  .results-table tbody tr {
    cursor: pointer;
  }

  .results-table tbody tr.selected-row {
    background: var(--accent-soft);
  }

  .results-json {
    margin: 0;
    padding: 8px;
    border-radius: var(--radius-sm);
    background: var(--surface-input);
    font-size: 10px;
    overflow-x: auto;
    max-height: 260px;
  }

  .hub-footer {
    display: flex;
    justify-content: space-between;
    font-size: 9.5px;
    color: var(--ink-muted);
    border-top: 1px solid var(--border-subtle);
    padding-top: 6px;
    flex-shrink: 0;
  }
</style>
