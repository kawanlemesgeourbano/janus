<script lang="ts">
  import { onMount } from 'svelte';
  import MascotCanvas from '../avatar/MascotCanvas.svelte';
  import { setupLogo } from '../avatar/logo';
  import Button from '../../components/common/Button.svelte';
  import { APP_VERSION, FONT_PRESETS, SECTORS, type FontPreset, type SectorId } from '../../app/config';
  import { supabaseService } from '../../services/supabase';
  import { tauriService } from '../../services/tauri';
  import {
    authUser,
    completeOnboardingPreferences,
    completeSupabaseAuth,
    notify,
    onboardingStage,
    prefs,
    reactMascot,
    savePrefs,
    setCornerMode,
    setFontPreset,
    setTheme,
    startLocalAccount,
    systemName,
    updatePrefs
  } from '../../app/state';
  import { dockWindow } from '../../app/navigation';
  import { Sound } from '../avatar/sound';

  const SECTOR_DETAILS: Record<Exclude<SectorId, ''>, string> = {
    producao: 'Aplicação ágil de divergências e rotina cadastral.',
    'controle-qualidade': 'Conferência técnica, tolerâncias e revisão de critérios.',
    'atendimento-externo': 'Apoio operacional e orientações a demandas externas.',
    gerencia: 'Visão consolidada, acompanhamento e padrões da equipe.'
  };

  type AuthView = 'choice' | 'login' | 'signup' | 'reset';

  let logoCanvas: HTMLCanvasElement | undefined = $state();
  let view = $state<AuthView>('choice');
  let email = $state('');
  let password = $state('');
  let confirmPassword = $state('');
  let showPassword = $state(false);
  let displayName = $state('');
  let busy = $state(false);
  let errorMsg = $state('');
  let infoMsg = $state('');
  let canResendConfirmation = $state(false);
  let selectedSector = $state<SectorId>('producao');

  $effect(() => {
    if ($onboardingStage === 'welcome') {
      errorMsg = '';
      infoMsg = '';
      canResendConfirmation = false;
      if (logoCanvas) {
        void setupLogo(logoCanvas).catch(() => {});
      }
    } else if ($onboardingStage === 'preferences') {
      selectedSector = $prefs.sector || 'producao';
    }
  });

  onMount(() => {
    if (logoCanvas) {
      void setupLogo(logoCanvas).catch(() => {});
    }
  });

  function switchAuthView(next: AuthView) {
    view = next;
    errorMsg = '';
    infoMsg = '';
    canResendConfirmation = false;
    Sound.play('navigate');
  }

  function chooseLocal() {
    errorMsg = '';
    infoMsg = '';
    startLocalAccount();
  }

  async function handleAuthSubmit(e: Event) {
    e.preventDefault();
    if (busy) return;
    errorMsg = '';
    infoMsg = '';
    canResendConfirmation = false;
    busy = true;
    try {
      if (view === 'login') {
        const user = await supabaseService.signInWithEmail(email, password);
        password = '';
        completeSupabaseAuth(user);
      } else if (view === 'signup') {
        if (password !== confirmPassword) {
          throw Error('As senhas informadas não coincidem.');
        }
        const res = await supabaseService.signUpWithEmail(email, password, displayName);
        password = '';
        confirmPassword = '';
        if (res.needsConfirmation) {
          infoMsg = 'Conta criada! Confirme o link enviado ao seu e-mail e depois faça login, ou continue com conta local.';
          canResendConfirmation = true;
          view = 'login';
          reactMascot('happy', 'connected');
        } else if (res.user) {
          completeSupabaseAuth(res.user);
        }
      } else if (view === 'reset') {
        await supabaseService.resetPassword(email);
        infoMsg = 'Link de redefinição enviado! Verifique sua caixa de entrada ou pasta de spam.';
        reactMascot('happy', 'connected');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errorMsg = msg;
      if (msg.toLowerCase().includes('confirme seu e-mail')) {
        canResendConfirmation = true;
      }
      reactMascot('glitch', 'glitch');
    } finally {
      busy = false;
    }
  }

  async function handleResendConfirmation() {
    if (busy || !email.trim()) return;
    busy = true;
    errorMsg = '';
    try {
      await supabaseService.resendConfirmation(email);
      infoMsg = 'E-mail de confirmação reenviado! Confira sua caixa de entrada.';
      canResendConfirmation = false;
      reactMascot('happy', 'connected');
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
      reactMascot('glitch', 'glitch');
    } finally {
      busy = false;
    }
  }

  async function togglePinnedPref(checked: boolean) {
    updatePrefs((p) => {
      p.pinned = checked;
    });
    reactMascot('wink', checked ? 'pin' : 'unpin');
    if (tauriService.isNative) {
      await tauriService.setAlwaysOnTop(checked).catch(() => {});
    }
  }

  async function handleAnchorChange(value: string) {
    updatePrefs((p) => {
      p.anchor = value;
    });
    if (tauriService.isNative && value !== 'custom') {
      await dockWindow(true).catch(() => {});
    }
  }

  function finishPreferences() {
    completeOnboardingPreferences(selectedSector);
  }

  function returnToApp() {
    onboardingStage.set('done');
    Sound.play('navigate');
  }
</script>

{#if $onboardingStage !== 'done'}
  <section
    id="onboarding-screen"
    class="onboarding-screen animate-fade-up"
    aria-label={$onboardingStage === 'welcome' ? 'Tela de abertura do Janus' : 'Seleção de preferências iniciais'}
  >
    {#if $onboardingStage === 'welcome'}
      <div class="onboarding-card">
        <div class="onboarding-hero">
          <div class="onboarding-mascot-wrap">
            <MascotCanvas />
          </div>
          <div class="onboarding-logo-wrap" title="Clique para reproduzir a animação">
            <canvas
              bind:this={logoCanvas}
              id="welcome-logo"
              role="img"
              aria-label="Janus animado"
              onclick={() => reactMascot('wave', 'greet')}
            ></canvas>
          </div>
          <p class="onboarding-tagline">Assistente corporativo · GI Geotecnologia</p>
        </div>

        {#if view === 'choice'}
          <div class="onboarding-choices">
            <p class="choice-heading">Como você deseja acessar o Janus?</p>

            <button
              id="choose-supabase-login"
              type="button"
              class="choice-card choice-primary"
              onclick={() => {
                switchAuthView('login');
                reactMascot('curious');
              }}
            >
              <span class="choice-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z" />
                </svg>
              </span>
              <span class="choice-copy">
                <strong>Conta online</strong>
                <small>Entre com e-mail e senha (ou crie/recupere sua conta).</small>
              </span>
              <span class="choice-arrow" aria-hidden="true">→</span>
            </button>

            <button
              id="choose-local-account"
              type="button"
              class="choice-card"
              onclick={chooseLocal}
            >
              <span class="choice-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                  <rect x="3" y="4" width="18" height="12" rx="2" />
                  <path d="M8 20h8M12 16v4" />
                </svg>
              </span>
              <span class="choice-copy">
                <strong>Conta local</strong>
                <small>Acesso imediato neste computador, sem precisar de login.</small>
              </span>
              <span class="choice-arrow" aria-hidden="true">→</span>
            </button>

            {#if $prefs.onboardingCompleted}
              <Button variant="ghost" style="width:100%;margin-top:2px;" onclick={returnToApp}>
                ← Voltar ao Janus
              </Button>
            {/if}
          </div>
        {:else}
          <form class="auth-form" onsubmit={handleAuthSubmit}>
            {#if view === 'reset'}
              <div class="reset-header">
                <strong>Recuperar senha</strong>
                <small>Informe o e-mail cadastrado para receber o link de redefinição.</small>
              </div>
            {:else}
              <div class="auth-mode-tabs" role="tablist" aria-label="Modo de conta online">
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === 'login'}
                  class:active={view === 'login'}
                  onclick={() => switchAuthView('login')}
                >
                  Entrar
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === 'signup'}
                  class:active={view === 'signup'}
                  onclick={() => switchAuthView('signup')}
                >
                  Criar conta
                </button>
              </div>
            {/if}

            {#if !supabaseService.isConfigured}
              <p class="auth-notice" role="status">
                Supabase não configurado neste build (.env ausente). Você pode continuar com conta local.
              </p>
            {/if}

            {#if view === 'signup'}
              <label class="field-label" style="margin-top:4px;" for="auth-name">NOME DE EXIBIÇÃO (OPCIONAL)</label>
              <input
                id="auth-name"
                type="text"
                maxlength="100"
                autocomplete="name"
                placeholder="Como o Janus deve chamar você"
                bind:value={displayName}
              />
            {/if}

            <label class="field-label" style="margin-top:6px;" for="auth-email">E-MAIL</label>
            <input
              id="auth-email"
              type="email"
              required
              autocomplete="email"
              placeholder="nome@empresa.com"
              bind:value={email}
            />

            {#if view !== 'reset'}
              <div class="password-label-row">
                <label class="field-label" style="margin:0;" for="auth-password">SENHA</label>
                {#if view === 'login'}
                  <button
                    id="auth-forgot-link"
                    type="button"
                    class="inline-link"
                    onclick={() => switchAuthView('reset')}
                  >
                    Esqueci minha senha
                  </button>
                {/if}
              </div>
              <div class="password-input-wrap">
                <input
                  id="auth-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  minlength="6"
                  autocomplete={view === 'login' ? 'current-password' : 'new-password'}
                  placeholder="Mínimo 6 caracteres"
                  bind:value={password}
                />
                <button
                  type="button"
                  class="password-eye"
                  aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                  onclick={() => {
                    showPassword = !showPassword;
                  }}
                >
                  {showPassword ? 'Ocultar' : 'Ver'}
                </button>
              </div>
            {/if}

            {#if view === 'signup'}
              <label class="field-label" style="margin-top:6px;" for="auth-confirm-password">CONFIRMAR SENHA</label>
              <input
                id="auth-confirm-password"
                type={showPassword ? 'text' : 'password'}
                required
                minlength="6"
                autocomplete="new-password"
                placeholder="Repita a senha"
                bind:value={confirmPassword}
              />
            {/if}

            {#if errorMsg}
              <p class="auth-error" role="alert">{errorMsg}</p>
            {/if}

            {#if infoMsg}
              <p class="auth-success" role="status">{infoMsg}</p>
            {/if}

            {#if canResendConfirmation}
              <button
                type="button"
                class="inline-link"
                style="align-self:flex-start;margin-top:4px;"
                disabled={busy}
                onclick={() => void handleResendConfirmation()}
              >
                Reenviar e-mail de confirmação
              </button>
            {/if}

            <div class="auth-actions">
              <Button id="auth-submit" type="submit" variant="primary" disabled={busy || !supabaseService.isConfigured}>
                {#if busy}
                  Aguarde…
                {:else if view === 'login'}
                  Entrar no Janus
                {:else if view === 'signup'}
                  Criar conta online
                {:else}
                  Enviar link de recuperação
                {/if}
              </Button>
              <div class="auth-secondary-row">
                <Button
                  variant="ghost"
                  disabled={busy}
                  onclick={() => switchAuthView(view === 'reset' ? 'login' : 'choice')}
                >
                  {view === 'reset' ? '← Voltar para entrar' : '← Voltar'}
                </Button>
                <Button variant="ghost" disabled={busy} onclick={chooseLocal}>
                  Usar conta local
                </Button>
              </div>
            </div>
          </form>
        {/if}

        <footer class="onboarding-footer">
          <span>Janus {APP_VERSION}</span>
          {#if $authUser}
            <span>· {$authUser.email}</span>
          {/if}
        </footer>
      </div>
    {:else if $onboardingStage === 'preferences'}
      <div class="onboarding-card onboarding-prefs-card">
        <div class="prefs-header">
          <span class="prefs-step">PASSO 2 DE 2 · PREFERÊNCIAS INICIAIS</span>
          <h2>Deixe o Janus do seu jeito</h2>
          <p class="small" style="margin:2px 0 0;">
            {$authUser
              ? `Conta online: ${$authUser.email}. `
              : 'Conta local ativa. '}Tudo aqui pode ser alterado depois em Configurações.
          </p>
        </div>

        <!-- Core preferences: Display name & Sector -->
        <div class="prefs-section">
          <label class="field-label" style="margin:0 0 4px;" for="onboarding-display-name">NOME DE EXIBIÇÃO</label>
          <input
            id="onboarding-display-name"
            type="text"
            maxlength="100"
            placeholder={$systemName ? `Usar "${$systemName}"` : 'Como o Janus deve chamar você'}
            value={$prefs.name}
            oninput={(e) =>
              updatePrefs((p) => {
                p.name = (e.currentTarget as HTMLInputElement).value;
              })}
          />

          <span class="field-label" style="margin:10px 0 6px;">SETOR DE ATUAÇÃO</span>
          <div class="sector-grid" role="radiogroup" aria-label="Escolha seu setor de atuação">
            {#each SECTORS as sector (sector.id)}
              <button
                type="button"
                role="radio"
                aria-checked={selectedSector === sector.id}
                class={['sector-option', selectedSector === sector.id && 'selected']}
                onclick={() => {
                  selectedSector = sector.id;
                  Sound.play('toggle');
                }}
              >
                <span class="sector-option-head">
                  <strong>{sector.label}</strong>
                  <span class="sector-dot" aria-hidden="true"></span>
                </span>
                <small>{SECTOR_DETAILS[sector.id]}</small>
              </button>
            {/each}
          </div>
        </div>

        <!-- Core toggles: Help, Mascot, Sounds -->
        <div class="prefs-section">
          <span class="field-label" style="margin:0 0 2px;">EXPERIÊNCIA</span>
          <label class="toggle">
            <span>
              <strong>Mostrar ajudas</strong>
              <small>Dicas de atalhos e descrições ao passar o mouse.</small>
            </span>
            <input
              id="onboarding-help-toggle"
              type="checkbox"
              checked={$prefs.showHelp}
              onchange={(e) =>
                updatePrefs((p) => {
                  p.showHelp = (e.currentTarget as HTMLInputElement).checked;
                })}
            />
          </label>
          <label class="toggle">
            <span>
              <strong>Personagem animado</strong>
              <small>Exibir o Janus no cabeçalho (desligue para centralizar o nome).</small>
            </span>
            <input
              id="onboarding-mascot-toggle"
              type="checkbox"
              checked={$prefs.assistant}
              onchange={(e) => {
                const checked = (e.currentTarget as HTMLInputElement).checked;
                updatePrefs((p) => {
                  p.assistant = checked;
                });
                void tauriService.setTracking(checked);
              }}
            />
          </label>
          <label class="toggle">
            <span>
              <strong>Sons do Janus</strong>
              <small>Reações sonoras sintetizadas ao interagir.</small>
            </span>
            <input
              id="onboarding-sound-toggle"
              type="checkbox"
              checked={$prefs.sound}
              onchange={(e) =>
                updatePrefs((p) => {
                  p.sound = (e.currentTarget as HTMLInputElement).checked;
                })}
            />
          </label>
        </div>

        <!-- Expandable menu: Appearance (Dark Theme, Rounded Corners, Opacity, Font) -->
        <details id="onboarding-appearance" class="prefs-accordion">
          <summary>
            <span>
              <strong>Aparência</strong>
              <small>Tema escuro, cantos, opacidade e fonte</small>
            </span>
            <svg class="accordion-chevron" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="m4 6 4 4 4-4" />
            </svg>
          </summary>

          <div class="accordion-body">
            <label class="toggle">
              <span>
                <strong>Tema escuro</strong>
                <small>Interface escura de alto contraste para jornadas longas.</small>
              </span>
              <input
                id="onboarding-dark-toggle"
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
                id="onboarding-corners-toggle"
                type="checkbox"
                checked={$prefs.corners === 'rounded'}
                onchange={(e) => setCornerMode((e.currentTarget as HTMLInputElement).checked ? 'rounded' : 'square')}
              />
            </label>

            <div class="range-group">
              <label class="range-row" for="onboarding-opacity">
                <span>Opacidade do painel</span>
                <output>{$prefs.opacity}%</output>
              </label>
              <input
                id="onboarding-opacity"
                type="range"
                min="25"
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
            </div>

            <div class="font-preset-block">
              <label class="field-label" style="margin:8px 0 5px;" for="onboarding-font-preset">FONTE DA INTERFACE</label>
              <div class="font-preset-grid" role="radiogroup" aria-label="Escolha a fonte da interface">
                {#each FONT_PRESETS as preset (preset.id)}
                  <button
                    type="button"
                    role="radio"
                    aria-checked={$prefs.fontPreset === preset.id}
                    class={['font-preset-card', $prefs.fontPreset === preset.id && 'selected']}
                    onclick={() => setFontPreset(preset.id as FontPreset)}
                  >
                    <strong style={`font-family:${preset.family} !important;`}>{preset.label}</strong>
                    <small>{preset.detail}</small>
                  </button>
                {/each}
              </div>
            </div>
          </div>
        </details>

        <!-- Expandable menu: Window (Pinned & Free/Custom Position) -->
        <details id="onboarding-window" class="prefs-accordion">
          <summary>
            <span>
              <strong>Janela</strong>
              <small>Painel fixado e posição na tela</small>
            </span>
            <svg class="accordion-chevron" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="m4 6 4 4 4-4" />
            </svg>
          </summary>

          <div class="accordion-body">
            <label class="toggle">
              <span>
                <strong>Painel fixado no topo</strong>
                <small>Mantém o Janus visível sobre outras janelas.</small>
              </span>
              <input
                id="onboarding-pinned-toggle"
                type="checkbox"
                checked={$prefs.pinned}
                onchange={(e) => void togglePinnedPref((e.currentTarget as HTMLInputElement).checked)}
              />
            </label>

            <label class="field-label" style="margin:8px 0 4px;" for="onboarding-anchor">POSIÇÃO NA TELA</label>
            <select
              id="onboarding-anchor"
              value={$prefs.anchor}
              onchange={(e) => void handleAnchorChange((e.currentTarget as HTMLSelectElement).value)}
            >
              <option value="custom">Onde eu deixar (padrão · livre)</option>
              <option value="top-right">Canto superior direito</option>
              <option value="top-left">Canto superior esquerdo</option>
              <option value="bottom-right">Canto inferior direito</option>
              <option value="bottom-left">Canto inferior esquerdo</option>
            </select>
            <p class="small" style="margin:4px 0 0;">
              Por padrão o Janus lembra automaticamente o lugar onde você arrastar a janela.
            </p>
          </div>
        </details>

        <div class="prefs-footer-actions">
          <Button
            variant="secondary"
            style="width:auto;white-space:nowrap;flex-shrink:0;"
            onclick={() => {
              onboardingStage.set('welcome');
              view = 'choice';
            }}
          >
            ← Voltar
          </Button>
          <Button id="finish-onboarding" variant="primary" onclick={finishPreferences}>
            Começar a usar o Janus →
          </Button>
        </div>
      </div>
    {/if}
  </section>
{/if}

<style>
  .onboarding-screen {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding: 12px 16px 20px;
    background: radial-gradient(circle at 50% 0%, rgba(105, 166, 207, 0.1), transparent 65%);
  }

  .onboarding-card {
    width: 100%;
    max-width: 400px;
    display: flex;
    flex-direction: column;
    gap: 13px;
    margin: auto;
  }

  .onboarding-prefs-card {
    max-width: 468px;
    gap: 10px;
  }

  .onboarding-hero {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: 4px;
    padding: 4px 0 2px;
  }

  .onboarding-mascot-wrap {
    transform: scale(1.1);
    margin-bottom: 2px;
  }

  .onboarding-logo-wrap {
    width: 210px;
    height: 74px;
    display: grid;
    place-items: center;
  }

  .onboarding-logo-wrap canvas {
    width: 100%;
    height: auto;
    max-height: 72px;
    object-fit: contain;
    cursor: pointer;
  }

  .onboarding-tagline {
    margin: 2px 0 0;
    font-size: 10.5px;
    color: var(--ink-muted);
    letter-spacing: 0.02em;
  }

  .choice-heading {
    margin: 0 0 2px;
    text-align: center;
    font-size: 11px;
    color: var(--ink-secondary);
    font-weight: 600;
  }

  .onboarding-choices {
    display: flex;
    flex-direction: column;
    gap: 9px;
  }

  .choice-card {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 12px;
    text-align: left;
    padding: 12px 14px;
    border-radius: var(--radius-md);
    border: 1.5px solid var(--border-card);
    background: var(--surface-card-strong);
    box-shadow: 0 2px 8px rgba(10, 22, 32, 0.07);
    transition: transform 0.14s ease, border-color 0.16s ease, background 0.16s ease, box-shadow 0.16s ease;
  }

  .choice-card:hover {
    transform: translateY(-1px);
    border-color: var(--border-accent);
    box-shadow: 0 5px 14px rgba(10, 22, 32, 0.12);
  }

  .choice-card.choice-primary {
    background: linear-gradient(135deg, #3c627c, #2d4e66);
    border-color: #29485d;
    color: #ffffff;
  }

  .choice-card.choice-primary:hover {
    background: linear-gradient(135deg, #456f8c, #335974);
  }

  .choice-card.choice-primary .choice-icon {
    background: rgba(255, 255, 255, 0.16);
    color: #ffffff;
  }

  .choice-card.choice-primary small {
    color: rgba(255, 255, 255, 0.85);
  }

  .choice-icon {
    width: 36px;
    height: 36px;
    border-radius: var(--radius-sm);
    background: var(--accent-soft);
    color: var(--accent);
    display: grid;
    place-items: center;
    flex-shrink: 0;
  }

  .choice-copy {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .choice-copy strong {
    font-size: 12px;
    font-weight: 700;
  }

  .choice-copy small {
    font-size: 10px;
    line-height: 1.4;
    color: var(--ink-secondary);
  }

  .choice-arrow {
    font-size: 15px;
    opacity: 0.72;
    flex-shrink: 0;
  }

  .auth-form {
    background: var(--surface-card-strong);
    border: 1px solid var(--border-card);
    border-radius: var(--radius-lg);
    padding: 13px 14px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    box-shadow: 0 3px 12px rgba(10, 22, 32, 0.08);
  }

  .reset-header {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin-bottom: 4px;
  }

  .reset-header strong {
    font-size: 12.5px;
    color: var(--ink-primary);
  }

  .reset-header small {
    font-size: 10px;
    color: var(--ink-secondary);
    line-height: 1.45;
  }

  .auth-mode-tabs {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4px;
    padding: 3px;
    border-radius: var(--radius-sm);
    background: var(--surface-muted);
    margin-bottom: 6px;
  }

  .auth-mode-tabs button {
    padding: 6px 8px;
    border-radius: var(--radius-xs);
    font-size: 11px;
    font-weight: 600;
    color: var(--ink-secondary);
    transition: background 0.15s ease, color 0.15s ease;
  }

  .auth-mode-tabs button.active {
    background: var(--surface-card-strong);
    color: var(--accent);
    box-shadow: 0 1px 3px rgba(10, 22, 32, 0.1);
  }

  .password-label-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-top: 6px;
  }

  .inline-link {
    font-size: 10px;
    font-weight: 600;
    color: var(--accent);
    text-decoration: underline;
    padding: 0;
  }

  .inline-link:hover {
    color: var(--accent-hover);
  }

  .password-input-wrap {
    position: relative;
    display: flex;
    align-items: center;
  }

  .password-input-wrap input {
    padding-right: 60px;
  }

  .password-eye {
    position: absolute;
    right: 8px;
    font-size: 9.5px;
    font-weight: 600;
    color: var(--ink-muted);
    padding: 3px 6px;
    border-radius: var(--radius-xs);
  }

  .password-eye:hover {
    color: var(--ink-primary);
    background: var(--surface-control);
  }

  .auth-error {
    margin: 6px 0 0;
    padding: 7px 9px;
    border-radius: var(--radius-sm);
    background: var(--danger-bg);
    color: var(--danger);
    font-size: 10.5px;
    line-height: 1.45;
  }

  .auth-success {
    margin: 6px 0 0;
    padding: 7px 9px;
    border-radius: var(--radius-sm);
    background: rgba(60, 110, 89, 0.16);
    color: var(--success);
    font-size: 10.5px;
    line-height: 1.45;
  }

  .auth-notice {
    margin: 2px 0 4px;
    padding: 6px 8px;
    border-radius: var(--radius-sm);
    background: var(--surface-muted);
    color: var(--ink-secondary);
    font-size: 10px;
    line-height: 1.45;
  }

  .auth-actions {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-top: 10px;
  }

  .auth-secondary-row {
    display: flex;
    justify-content: space-between;
    gap: 6px;
  }

  .onboarding-footer {
    display: flex;
    justify-content: center;
    gap: 6px;
    font-size: 10px;
    color: var(--ink-muted);
  }

  .prefs-header {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .prefs-step {
    font-size: 9.5px;
    font-weight: 700;
    letter-spacing: 0.06em;
    color: var(--accent);
  }

  .prefs-header h2 {
    margin: 0;
    font-size: 16.5px;
    color: var(--ink-primary);
  }

  .prefs-section {
    background: var(--surface-card-strong);
    border: 1px solid var(--border-card);
    border-radius: var(--radius-md);
    padding: 10px 12px;
  }

  .sector-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
    gap: 6px;
  }

  .sector-option {
    width: 100%;
    text-align: left;
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    border: 1.5px solid var(--border-card);
    background: var(--surface-card);
    display: flex;
    flex-direction: column;
    gap: 2px;
    transition: border-color 0.14s ease, background 0.14s ease;
  }

  .sector-option:hover {
    border-color: var(--border-accent);
  }

  .sector-option.selected {
    border-color: var(--accent);
    background: var(--accent-soft);
  }

  .sector-option-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .sector-option strong {
    font-size: 11px;
    color: var(--ink-primary);
  }

  .sector-option small {
    font-size: 9.5px;
    line-height: 1.38;
    color: var(--ink-secondary);
  }

  .sector-dot {
    width: 12px;
    height: 12px;
    border-radius: 50%;
    border: 2px solid var(--border-accent);
    flex-shrink: 0;
  }

  .sector-option.selected .sector-dot {
    border-color: var(--accent);
    background: var(--accent);
    box-shadow: inset 0 0 0 2.5px var(--surface-card-strong);
  }

  /* Expandable Appearance & Window accordions */
  .prefs-accordion {
    background: var(--surface-card-strong);
    border: 1px solid var(--border-card);
    border-radius: var(--radius-md);
    overflow: hidden;
  }

  .prefs-accordion summary {
    list-style: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px 12px;
    cursor: pointer;
    user-select: none;
  }

  .prefs-accordion summary::-webkit-details-marker {
    display: none;
  }

  .prefs-accordion summary span {
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .prefs-accordion summary strong {
    font-size: 11.5px;
    color: var(--accent);
  }

  .prefs-accordion summary small {
    font-size: 9.5px;
    color: var(--ink-muted);
  }

  .accordion-chevron {
    color: var(--ink-muted);
    transition: transform 0.18s ease;
    flex-shrink: 0;
  }

  .prefs-accordion[open] .accordion-chevron {
    transform: rotate(180deg);
  }

  .accordion-body {
    padding: 2px 12px 12px;
    border-top: 1px solid var(--border-subtle);
  }

  .range-group {
    margin-top: 8px;
  }

  .range-row {
    display: flex;
    justify-content: space-between;
    font-size: 10.5px;
    color: var(--ink-secondary);
    margin-bottom: 4px;
  }

  .font-preset-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }

  .font-preset-card {
    text-align: left;
    padding: 8px 9px;
    border-radius: var(--radius-sm);
    border: 1.5px solid var(--border-card);
    background: var(--surface-card);
    display: flex;
    flex-direction: column;
    gap: 2px;
    transition: border-color 0.14s ease, background 0.14s ease;
  }

  .font-preset-card:hover {
    border-color: var(--border-accent);
  }

  .font-preset-card.selected {
    border-color: var(--accent);
    background: var(--accent-soft);
  }

  .font-preset-card strong {
    font-size: 11px;
    color: var(--ink-primary);
  }

  .font-preset-card small {
    font-size: 9px;
    line-height: 1.35;
    color: var(--ink-secondary);
  }

  .prefs-footer-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 2px;
  }
</style>
