<script lang="ts">
  import { tick } from 'svelte';
  import Button from '../../components/common/Button.svelte';
  import Loading from '../../components/feedback/Loading.svelte';
  import { projectLabel } from '../../models/project-ui.mjs';
  import { sendAiMessage } from './ai';
  import { APP_VERSION } from '../../app/config';
  import {
    activeCity,
    activeGuidance,
    aiBusy,
    chatHistories,
    chatOpen,
    connectedAgent,
    prefs,
    radialShown,
    reactMascot,
    setMascotActivity
  } from '../../app/state';
  import { closeChat, openSettings } from '../../app/navigation';
  import { Sound } from '../avatar/sound';

  let question = $state('');
  let includeContext = $state(false);
  let transcriptEl: HTMLDivElement | undefined = $state();

  let messages = $derived($chatHistories[$prefs.city] ?? []);

  async function scrollBottom() {
    await tick();
    if (transcriptEl) transcriptEl.scrollTop = transcriptEl.scrollHeight;
  }

  function clearConversation() {
    if ($aiBusy) return;
    Sound.play('clear');
    reactMascot('happy');
    chatHistories.update((map) => ({ ...map, [$prefs.city]: [] }));
  }

  async function handleSend() {
    if ($aiBusy) return;
    if (!$connectedAgent) {
      await closeChat();
      openSettings('agent');
      return;
    }
    const text = question.trim();
    if (!text) return;

    const cityId = $prefs.city;
    const prevList = $chatHistories[cityId] ?? [];
    const reference = includeContext
      ? {
          projeto: projectLabel($activeCity.name),
          divergencias: $activeCity.items,
          parametros: $activeGuidance
        }
      : undefined;

    question = '';
    aiBusy.set(true);
    setMascotActivity('thinking', 'send');
    chatHistories.update((map) => ({
      ...map,
      [cityId]: [...(map[cityId] ?? []), { role: 'user', text }]
    }));
    await scrollBottom();

    try {
      const answer = await sendAiMessage(text, prevList, reference, $prefs.geminiModel);
      chatHistories.update((map) => ({
        ...map,
        [cityId]: [...(map[cityId] ?? []), { role: 'assistant', text: answer }]
      }));
      reactMascot('respond', 'response');
    } catch (e) {
      chatHistories.update((map) => ({
        ...map,
        [cityId]: [...(map[cityId] ?? []), { role: 'error', text: String(e) }]
      }));
      reactMascot('glitch', 'glitch');
    } finally {
      aiBusy.set(false);
      setMascotActivity($chatOpen ? 'listening' : 'idle');
      await scrollBottom();
      document.getElementById('ai-question')?.focus();
    }
  }

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      void handleSend();
    }
  }
</script>

<section id="janus-chat" class="janus-chat" aria-label="Chat do Janus">
  <div class="chat-toolbar">
    <Button
      id="close-chat"
      variant="secondary"
      aria-label={$radialShown ? 'Voltar ao menu circular' : 'Voltar ao painel'}
      onclick={() => void closeChat()}
    >
      {$radialShown ? '← Menu circular' : '← Voltar ao painel'}
    </Button>
    <Button
      id="clear-chat"
      variant="ghost"
      disabled={$aiBusy || !messages.length}
      title={$prefs.showHelp ? 'Limpar conversa deste projeto' : undefined}
      onclick={clearConversation}
    >
      Limpar conversa
    </Button>
  </div>

  <div class="chat-intro">
    <div class="speech-bubble">
      <strong>Converse com o Janus</strong>
      <span>Uma ajuda para o seu projeto.</span>
    </div>
  </div>

  <div bind:this={transcriptEl} id="chat-transcript" class="chat-transcript" role="log" aria-label="Conversa" aria-live="polite">
    {#if !messages.length}
      <div class="chat-welcome">
        <h3>Em que posso ajudar?</h3>
        <p class="small">Faça uma pergunta, peça uma explicação ou converse sobre o projeto.</p>
        <p class="small">A conversa fica disponível enquanto o Janus estiver aberto.</p>
      </div>
    {/if}

    {#if !$connectedAgent}
      <div style="text-align:center;margin-bottom:12px;">
        <p class="small" style="margin-bottom:8px;">Conecte um agente IA nas configurações para enviar mensagens.</p>
        <Button
          id="chat-connect"
          variant="secondary"
          onclick={async () => {
            await closeChat();
            openSettings('agent');
          }}
        >
          Conectar agente IA
        </Button>
      </div>
    {/if}

    {#each messages as msg, i (i)}
      <div class={`chat-message chat-message-${msg.role} animate-fade-up`}>
        <span class="chat-author">
          {msg.role === 'user' ? 'Você' : msg.role === 'error' ? 'Não foi possível responder' : 'Janus'}
        </span>
        <p>{msg.text}</p>
      </div>
    {/each}

    {#if $aiBusy}
      <Loading label="Janus está pensando" />
    {/if}
  </div>

  <div class="chat-compose">
    <label class="field-label" style="margin:0" for="ai-question">SUA MENSAGEM</label>
    <textarea
      id="ai-question"
      rows="2"
      maxlength="10000"
      placeholder="Escreva sua mensagem…"
      bind:value={question}
      onkeydown={handleKeydown}
    ></textarea>
    <div class="chat-compose-actions">
      <small data-help class="small" style="margin:0">Enter envia · Shift + Enter pula linha</small>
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

  <label class="chat-context">
    <input type="checkbox" bind:checked={includeContext} />
    Incluir divergências e parâmetros do projeto
  </label>

  <p class="chat-privacy">
    Ao enviar, sua mensagem, as últimas mensagens da conversa e o conteúdo marcado vão para o provedor de IA conectado.
  </p>
  <span class="small" style="text-align:center;margin:0;">Janus {APP_VERSION}</span>
</section>
