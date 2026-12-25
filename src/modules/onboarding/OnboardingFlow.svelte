<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import MascotCanvas from '../avatar/MascotCanvas.svelte';
  import { setupLogo } from '../avatar/logo';
  import Button from '../../components/common/Button.svelte';
  import {
    APP_VERSION,
    FONT_PRESETS,
    SELF_SELECTABLE_SECTORS,
    type FontPreset,
    type SectorId
  } from '../../app/config';
  import { supabaseService } from '../../services/supabase';
  import { tauriService } from '../../services/tauri';
  import {
    authUser,
    completeOnboardingPreferences,
    completeSupabaseAuth,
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
  import { dockWindow, savePositionSlot, usePositionSlot } from '../../app/navigation';
  import { Sound } from '../avatar/sound';

  type AuthView = 'choice' | 'login' | 'signup' | 'confirm' | 'reset';

  let logoCanvas: HTMLCanvasElement | undefined = $state();
  let introPhase = $state<'splash' | 'ready'>('splash');
  let view = $state<AuthView>('choice');

  let email = $state('');
  let password = $state('');
  let confirmPassword = $state('');
  let otpCode = $state('');
  let showPassword = $state(false);
  let displayName = $state('');
  let resetStep = $state<'request' | 'verify'>('request');

  let busy = $state(false);
  let errorMsg = $state('');
  let infoMsg = $state('');
  let canConfirmNow = $state(false);
  let resendCooldown = $state(0);
  let selectedSector = $state<SectorId>('producao');

  let splashTimer = 0;
  let cooldownInterval = 0;

  let isAdminGerencia = $derived($authUser?.adminSector === 'gerencia');

  let passwordsTyped = $derived(password.length > 0 && confirmPassword.length > 0);
  let passwordsMatch = $derived(password.length >= 6 && password === confirmPassword);
  let passwordMismatch = $derived(confirmPassword.length > 0 && password !== confirmPassword);

  function startSplash() {
    window.clearTimeout(splashTimer);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      introPhase = 'ready';
      return;
    }
    introPhase = 'splash';
    splashTimer = window.setTimeout(() => {
      introPhase = 'ready';
    }, 1350);
  }

  function skipSplash() {
    if (introPhase === 'splash') {
      window.clearTimeout(splashTimer);
      introPhase = 'ready';
    }
  }

  function startResendCooldown(seconds = 45) {
    window.clearInterval(cooldownInterval);
    resendCooldown = seconds;
    cooldownInterval = window.setInterval(() => {
      if (resendCooldown <= 1) {
        resendCooldown = 0;
        window.clearInterval(cooldownInterval);
      } else {
        resendCooldown -= 1;
      }
    }, 1000);
  }

  $effect(() => {
    if ($onboardingStage === 'welcome') {
      errorMsg = '';
      infoMsg = '';
      canConfirmNow = false;
      if (logoCanvas) {
        void setupLogo(logoCanvas).catch(() => {});
      }
    } else if ($onboardingStage === 'preferences') {
      if ($authUser?.adminSector === 'gerencia') {
        selectedSector = 'gerencia';
      } else {
        const cur = $prefs.sector;
        selectedSector =
          cur && cur !== 'gerencia' ? cur : 'producao';
      }
    }
  });

  onMount(() => {
    startSplash();
    if (logoCanvas) {
      void setupLogo(logoCanvas).catch(() => {});
    }
  });

  onDestroy(() => {
    window.clearTimeout(splashTimer);
    window.clearInterval(cooldownInterval);
  });

  function switchAuthView(next: AuthView) {
    skipSplash();
    view = next;
    errorMsg = '';
    infoMsg = '';
    canConfirmNow = false;
    if (next === 'reset') {
      resetStep = 'request';
      otpCode = '';
      password = '';
      confirmPassword = '';
    } else if (next === 'confirm') {
      otpCode = '';
    } else if (next === 'login' || next === 'signup') {
      confirmPassword = '';
    }
    Sound.play('navigate');
  }

  function chooseLocal() {
    skipSplash();
    errorMsg = '';
    infoMsg = '';
    startLocalAccount();
  }

  async function handleAuthSubmit(e: Event) {
    e.preventDefault();
    if (busy) return;
    errorMsg = '';
    infoMsg = '';
    canConfirmNow = false;

    if (view === 'signup') {
      if (password.length < 6) {
        errorMsg = 'A senha deve ter pelo menos 6 caracteres.';
        return;
      }
      if (password !== confirmPassword) {
        errorMsg = 'As senhas informadas não coincidem. Verifique os dois campos.';
        return;
      }
    }

    if (view === 'reset' && resetStep === 'verify') {
      if (otpCode.replace(/\s+/g, '').length < 6) {
        errorMsg = 'Digite o código de 6 dígitos enviado ao seu e-mail.';
        return;
      }
      if (password.length < 6) {
        errorMsg = 'A nova senha deve ter pelo menos 6 caracteres.';
        return;
      }
      if (password !== confirmPassword) {
        errorMsg = 'As senhas informadas não coincidem.';
        return;
      }
    }

    busy = true;
    try {
      if (view === 'login') {
        const user = await supabaseService.signInWithEmail(email, password);
        password = '';
        completeSupabaseAuth(user);
      } else if (view === 'signup') {
        const res = await supabaseService.signUpWithEmail(email, password, displayName);
        password = '';
        confirmPassword = '';
        if (res.needsConfirmation) {
          view = 'confirm';
          otpCode = '';
          infoMsg = `Enviamos a confirmação para ${email.trim()}. Digite o código de 6 dígitos abaixo ou confirme pelo e-mail.`;
          startResendCooldown(30);
          reactMascot('happy', 'connected');
        } else if (res.user) {
          completeSupabaseAuth(res.user);
        }
      } else if (view === 'confirm') {
        const user = await supabaseService.verifySignupOtp(email, otpCode);
        otpCode = '';
        completeSupabaseAuth(user);
      } else if (view === 'reset') {
        if (resetStep === 'request') {
          await supabaseService.resetPassword(email);
          resetStep = 'verify';
          otpCode = '';
          password = '';
          confirmPassword = '';
          infoMsg = `Código de recuperação enviado para ${email.trim()}! Confira sua caixa de entrada ou spam.`;
          startResendCooldown(30);
          reactMascot('happy', 'connected');
        } else {
          const user = await supabaseService.verifyRecoveryAndSetPassword(email, otpCode, password);
          otpCode = '';
          password = '';
          confirmPassword = '';
          infoMsg = 'Senha atualizada com sucesso!';
          completeSupabaseAuth(user);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errorMsg = msg;
      if (msg.toLowerCase().includes('confirme seu e-mail')) {
        canConfirmNow = true;
      }
      reactMascot('glitch', 'glitch');
    } finally {
      busy = false;
    }
  }

  async function handleResendConfirmation() {
    if (busy || resendCooldown > 0 || !email.trim()) return;
    busy = true;
    errorMsg = '';
    try {
      await supabaseService.resendConfirmation(email);
      infoMsg = `Novo e-mail de confirmação enviado para ${email.trim()}! Verifique sua caixa de entrada e a pasta de spam.`;
      startResendCooldown(45);
      reactMascot('happy', 'connected');
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
      reactMascot('glitch', 'glitch');
    } finally {
      busy = false;
    }
  }

  async function handleResendRecovery() {
    if (busy || resendCooldown > 0 || !email.trim()) return;
    busy = true;
    errorMsg = '';
    try {
      await supabaseService.resetPassword(email);
      infoMsg = `Novo código de recuperação enviado para ${email.trim()}!`;
      startResendCooldown(45);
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
    completeOnboardingPreferences(isAdminGerencia ? 'gerencia' : selectedSector);
  }

  function returnToApp() {
    onboardingStage.set('done');
    Sound.play('navigate');
  }
</script>

{#if $onboardingStage !== 'done'}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <section
    id="onboarding-screen"
    class={['onboarding-screen', $onboardingStage === 'welcome' && introPhase === 'splash' && 'is-splash']}
    aria-label={$onboardingStage === 'welcome' ? 'Tela de abertura do Janus' : 'Seleção de preferências iniciais'}
    onclick={skipSplash}
  >
    {#if $onboardingStage === 'welcome'}
      <div class="onboarding-card">
        <div class={['onboarding-hero', introPhase === 'splash' ? 'hero-splash' : 'hero-settled']}>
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

        <div class={['onboarding-reveal', introPhase === 'ready' && 'visible']}>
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
              {#if view === 'confirm'}
                <div class="reset-header">
                  <strong>Confirmar e-mail</strong>
                  <small>Digite o código de 6 dígitos enviado para <b>{email || 'seu e-mail'}</b>.</small>
                </div>
              {:else if view === 'reset'}
                <div class="reset-header">
                  <strong>Recuperar senha</strong>
                  <small>
                    {resetStep === 'request'
                      ? 'Informe seu e-mail para receber o código de redefinição.'
                      : `Informe o código recebido em ${email.trim() || 'seu e-mail'} e escolha sua nova senha.`}
                  </small>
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

              {#if view === 'confirm' || (view === 'reset' && resetStep === 'verify')}
                <label class="field-label" style="margin-top:6px;" for="auth-otp">CÓDIGO DE 6 DÍGITOS</label>
                <input
                  id="auth-otp"
                  type="text"
                  inputmode="numeric"
                  maxlength="8"
                  required
                  autocomplete="one-time-code"
                  placeholder="000000"
                  class="otp-input"
                  bind:value={otpCode}
                />
              {/if}

              {#if view === 'login' || view === 'signup' || (view === 'reset' && resetStep === 'verify')}
                <div class="password-label-row">
                  <label class="field-label" style="margin:0;" for="auth-password">
                    {view === 'reset' ? 'NOVA SENHA' : 'SENHA'}
                  </label>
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

              {#if view === 'signup' || (view === 'reset' && resetStep === 'verify')}
                <label class="field-label" style="margin-top:6px;" for="auth-confirm-password">
                  {view === 'reset' ? 'CONFIRMAR NOVA SENHA' : 'CONFIRMAR SENHA'}
                </label>
                <div class="password-input-wrap">
                  <input
                    id="auth-confirm-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minlength="6"
                    autocomplete="new-password"
                    placeholder="Repita a senha"
                    class={[passwordMismatch && 'input-invalid', passwordsMatch && 'input-valid']}
                    bind:value={confirmPassword}
                  />
                </div>
                {#if passwordsTyped}
                  <p class={['password-match-hint', passwordsMatch ? 'ok' : 'bad']} role="status">
                    {passwordsMatch ? '✓ As senhas coincidem' : '✗ As senhas não coincidem'}
                  </p>
                {/if}
              {/if}

              {#if errorMsg}
                <p class="auth-error" role="alert">{errorMsg}</p>
              {/if}

              {#if infoMsg}
                <p class="auth-success" role="status">{infoMsg}</p>
              {/if}

              {#if canConfirmNow}
                <button
                  type="button"
                  class="inline-link"
                  style="align-self:flex-start;margin-top:4px;"
                  onclick={() => switchAuthView('confirm')}
                >
                  Inserir código de confirmação / Reenviar e-mail →
                </button>
              {/if}

              {#if view === 'confirm'}
                <div class="confirm-helper-row">
                  <button
                    type="button"
                    class="inline-link"
                    disabled={busy || resendCooldown > 0}
                    onclick={() => void handleResendConfirmation()}
                  >
                    {resendCooldown > 0
                      ? `Reenviar confirmação (${resendCooldown}s)`
                      : 'Reenviar e-mail de confirmação'}
                  </button>
                  <button
                    type="button"
                    class="inline-link"
                    disabled={busy}
                    onclick={() => switchAuthView('login')}
                  >
                    Já confirmei no link → Entrar
                  </button>
                </div>
              {:else if view === 'reset'}
                <div class="confirm-helper-row">
                  {#if resetStep === 'request'}
                    <button
                      type="button"
                      class="inline-link"
                      onclick={() => {
                        resetStep = 'verify';
                        errorMsg = '';
                      }}
                    >
                      Já tenho o código de 6 dígitos
                    </button>
                  {:else}
                    <button
                      type="button"
                      class="inline-link"
                      disabled={busy || resendCooldown > 0}
                      onclick={() => void handleResendRecovery()}
                    >
                      {resendCooldown > 0
                        ? `Reenviar código (${resendCooldown}s)`
                        : 'Reenviar código'}
                    </button>
                  {/if}
                </div>
              {/if}

              <div class="auth-actions">
                <Button
                  id="auth-submit"
                  type="submit"
                  variant="primary"
                  disabled={busy ||
                    !supabaseService.isConfigured ||
                    ((view === 'signup' || (view === 'reset' && resetStep === 'verify')) && passwordMismatch)}
                >
                  {#if busy}
                    Aguarde…
                  {:else if view === 'login'}
                    Entrar no Janus
                  {:else if view === 'signup'}
                    Criar conta online
                  {:else if view === 'confirm'}
                    Confirmar código e entrar
                  {:else if resetStep === 'request'}
                    Enviar código de recuperação
                  {:else}
                    Redefinir senha e entrar
                  {/if}
                </Button>
                <div class="auth-secondary-row">
                  <Button
                    variant="ghost"
                    disabled={busy}
                    onclick={() =>
                      switchAuthView(view === 'reset' || view === 'confirm' ? 'login' : 'choice')}
                  >
                    {view === 'reset' || view === 'confirm' ? '← Voltar para entrar' : '← Voltar'}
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
      </div>
    {:else if $onboardingStage === 'preferences'}
      <div class="onboarding-card onboarding-prefs-card animate-fade-up">
        <div class="prefs-header">
          <span class="prefs-step">PASSO 2 DE 2 · PREFERÊNCIAS INICIAIS</span>
          <h2>Deixe o Janus do seu jeito</h2>
          <p class="small" style="margin:2px 0 0;">
            {$authUser
              ? `Conta online: ${$authUser.email}. `
              : 'Conta local ativa. '}Tudo aqui pode ser alterado depois em Configurações.
          </p>
        </div>

        <!-- Core preferences: Display name & 3 Square Sector Cards (no descriptions) -->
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

          <span class="field-label" style="margin:12px 0 6px;">SETOR</span>
          {#if isAdminGerencia}
            <div class="admin-sector-box" role="status">
              <strong>Gerência</strong>
              <small>Setor atribuído pelo administrador via Supabase.</small>
            </div>
          {:else}
            <div class="sector-square-grid" role="radiogroup" aria-label="Escolha seu setor">
              {#each SELF_SELECTABLE_SECTORS as sector (sector.id)}
                <button
                  type="button"
                  role="radio"
                  aria-checked={selectedSector === sector.id}
                  class={['sector-square-card', selectedSector === sector.id && 'selected']}
                  onclick={() => {
                    selectedSector = sector.id;
                    Sound.play('toggle');
                  }}
                >
                  <span class="sector-square-icon" aria-hidden="true">
                    {#if sector.id === 'controle-qualidade'}
                      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M12 3 4 7v6c0 4.5 3.4 7.7 8 9 4.6-1.3 8-4.5 8-9V7l-8-4z" />
                        <path d="m9 12 2 2 4-4" />
                      </svg>
                    {:else if sector.id === 'producao'}
                      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                        <rect x="3" y="3" width="7" height="7" rx="1.5" />
                        <rect x="14" y="3" width="7" height="7" rx="1.5" />
                        <rect x="14" y="14" width="7" height="7" rx="1.5" />
                        <rect x="3" y="14" width="7" height="7" rx="1.5" />
                      </svg>
                    {:else}
                      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M4 12a8 8 0 0 1 16 0" />
                        <rect x="2" y="12" width="4" height="6" rx="1.5" />
                        <rect x="18" y="12" width="4" height="6" rx="1.5" />
                        <path d="M18 18a4 4 0 0 1-4 4h-2" />
                      </svg>
                    {/if}
                  </span>
                  <strong>{sector.label}</strong>
                </button>
              {/each}
            </div>
          {/if}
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

        <!-- Expandable menu: Appearance -->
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
              <span class="field-label" style="margin:8px 0 5px;">FONTE DA INTERFACE</span>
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

        <!-- Expandable menu: Window (Pinned, Free / Top-Center / 3 Position Slots) -->
        <details id="onboarding-window" class="prefs-accordion">
          <summary>
            <span>
              <strong>Janela</strong>
              <small>Painel fixado e posições salvas</small>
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

            <span class="field-label" style="margin:8px 0 5px;">POSIÇÃO NA TELA</span>
            <div class="onboarding-pos-grid">
              <button
                type="button"
                class={['onboarding-pos-btn', $prefs.anchor === 'custom' && 'selected']}
                onclick={() => void handleAnchorChange('custom')}
              >
                Onde eu deixar
              </button>
              <button
                type="button"
                class={['onboarding-pos-btn', $prefs.anchor === 'top-center' && 'selected']}
                onclick={() => void handleAnchorChange('top-center')}
              >
                Em cima centralizado
              </button>
            </div>

            <div class="onboarding-slots-row">
              {#each [0, 1, 2] as idx (idx)}
                {@const point = $prefs.positionSlots[idx]}
                {@const active = $prefs.anchor === `slot-${idx + 1}`}
                <button
                  type="button"
                  class={['onboarding-slot-chip', active && 'selected']}
                  onclick={() =>
                    point
                      ? void usePositionSlot(idx as 0 | 1 | 2)
                      : void savePositionSlot(idx as 0 | 1 | 2)}
                >
                  <strong>Slot {idx + 1}</strong>
                  <small>{point ? 'Salvo' : 'Salvar atual'}</small>
                </button>
              {/each}
            </div>
          </div>
        </details>

        <div class="prefs-footer-actions">
          <Button
            variant="secondary"
            style="width:auto;white-space:nowrap;flex-shrink:0;"
            onclick={() => {
              onboardingStage.set('welcome');
              view = 'choice';
              introPhase = 'ready';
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
    background: radial-gradient(circle at 50% 10%, rgba(105, 166, 207, 0.14), transparent 65%);
  }

  .onboarding-screen.is-splash {
    overflow: hidden;
    cursor: pointer;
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
    transition: transform 0.72s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.45s ease;
    will-change: transform;
  }

  .onboarding-hero.hero-splash {
    transform: translateY(96px) scale(1.14);
  }

  .onboarding-hero.hero-settled {
    transform: translateY(0) scale(1);
  }

  .onboarding-reveal {
    display: flex;
    flex-direction: column;
    gap: 12px;
    opacity: 0;
    transform: translateY(22px);
    pointer-events: none;
    transition: opacity 0.48s ease 0.18s, transform 0.56s cubic-bezier(0.22, 1, 0.36, 1) 0.14s;
  }

  .onboarding-reveal.visible {
    opacity: 1;
    transform: translateY(0);
    pointer-events: auto;
  }

  .onboarding-mascot-wrap {
    transform: scale(1.12);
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
    transition: filter 0.22s ease;
  }

  :global([data-theme='dark']) .onboarding-logo-wrap canvas {
    filter: brightness(1.42) contrast(1.08) saturate(1.18)
      drop-shadow(0 0 1px rgba(215, 236, 255, 0.65))
      drop-shadow(0 2px 10px rgba(105, 166, 207, 0.36));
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
    font-size: 14px;
    font-weight: 700;
    opacity: 0.72;
  }

  /* Auth form */
  .auth-form {
    display: flex;
    flex-direction: column;
    gap: 5px;
    background: var(--surface-card);
    border: 1px solid var(--border-card);
    border-radius: var(--radius-lg);
    padding: 13px;
  }

  .auth-mode-tabs {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 5px;
    background: var(--surface-muted);
    padding: 3px;
    border-radius: var(--radius-sm);
    margin-bottom: 4px;
  }

  .auth-mode-tabs button {
    font-size: 11px;
    font-weight: 600;
    padding: 6px 8px;
    border-radius: var(--radius-xs);
    color: var(--ink-muted);
    transition: background 0.15s ease, color 0.15s ease;
  }

  .auth-mode-tabs button.active {
    background: var(--surface-card-strong);
    color: var(--accent);
    box-shadow: 0 1px 3px rgba(10, 22, 32, 0.1);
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
    color: var(--ink-muted);
    line-height: 1.4;
  }

  .otp-input {
    letter-spacing: 0.34em;
    font-size: 15px !important;
    font-weight: 700;
    text-align: center;
  }

  .password-label-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-top: 6px;
  }

  .inline-link {
    font-size: 10px;
    font-weight: 600;
    color: var(--accent);
    padding: 2px 4px;
    border-radius: var(--radius-xs);
  }

  .inline-link:hover:not(:disabled) {
    background: var(--accent-soft);
  }

  .inline-link:disabled {
    opacity: 0.55;
    cursor: default;
  }

  .confirm-helper-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    margin-top: 4px;
  }

  .password-input-wrap {
    position: relative;
    display: flex;
    align-items: center;
  }

  .password-input-wrap input {
    padding-right: 60px;
  }

  .input-invalid {
    border-color: var(--danger) !important;
  }

  .input-valid {
    border-color: var(--success) !important;
  }

  .password-match-hint {
    margin: 2px 0 0;
    font-size: 10px;
    font-weight: 600;
  }

  .password-match-hint.ok {
    color: var(--success);
  }

  .password-match-hint.bad {
    color: var(--danger);
  }

  .password-eye {
    position: absolute;
    right: 6px;
    font-size: 9.5px;
    font-weight: 650;
    color: var(--accent);
    padding: 3px 6px;
    border-radius: var(--radius-xs);
    background: var(--surface-control);
  }

  .password-eye:hover {
    background: var(--surface-control-hover);
  }

  .auth-error {
    margin: 5px 0 0;
    padding: 7px 9px;
    border-radius: var(--radius-sm);
    background: var(--danger-bg);
    color: var(--danger);
    font-size: 10.5px;
    line-height: 1.4;
  }

  .auth-success {
    margin: 5px 0 0;
    padding: 7px 9px;
    border-radius: var(--radius-sm);
    background: rgba(60, 110, 89, 0.16);
    color: var(--success);
    font-size: 10.5px;
    line-height: 1.4;
  }

  .auth-notice {
    margin: 2px 0 4px;
    padding: 7px 9px;
    border-radius: var(--radius-sm);
    background: var(--accent-soft);
    color: var(--accent);
    font-size: 10px;
    line-height: 1.4;
  }

  .auth-actions {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-top: 8px;
  }

  .auth-secondary-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .onboarding-footer {
    display: flex;
    justify-content: center;
    gap: 6px;
    font-size: 9.5px;
    color: var(--ink-muted);
    padding-top: 2px;
  }

  /* Preferences step */
  .prefs-header {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .prefs-step {
    font-size: 9px;
    font-weight: 700;
    letter-spacing: 0.08em;
    color: var(--accent);
  }

  .prefs-header h2 {
    margin: 0;
    font-size: 15px;
    color: var(--ink-primary);
  }

  .prefs-section {
    background: var(--surface-card);
    border: 1px solid var(--border-card);
    border-radius: var(--radius-md);
    padding: 11px 12px;
  }

  .admin-sector-box {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 10px 12px;
    border-radius: var(--radius-md);
    border: 1.5px solid var(--border-accent);
    background: var(--accent-soft);
  }

  .admin-sector-box strong {
    font-size: 12px;
    color: var(--accent);
  }

  .admin-sector-box small {
    font-size: 10px;
    color: var(--ink-secondary);
  }

  /* 3 Square Sector Cards without descriptions */
  .sector-square-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
  }

  .sector-square-card {
    aspect-ratio: 1 / 0.92;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    gap: 8px;
    padding: 10px 8px;
    border-radius: var(--radius-md);
    border: 1.5px solid var(--border-card);
    background: var(--surface-card-strong);
    color: var(--ink-primary);
    transition: border-color 0.16s ease, background 0.16s ease, transform 0.14s ease, box-shadow 0.16s ease;
  }

  .sector-square-card:hover {
    border-color: var(--border-accent);
    transform: translateY(-1px);
  }

  .sector-square-card.selected {
    border-color: var(--accent);
    background: var(--accent-soft);
    box-shadow: 0 3px 10px rgba(10, 22, 32, 0.08);
  }

  .sector-square-icon {
    width: 34px;
    height: 34px;
    border-radius: var(--radius-sm);
    background: var(--surface-control);
    color: var(--accent);
    display: grid;
    place-items: center;
  }

  .sector-square-card.selected .sector-square-icon {
    background: var(--accent);
    color: var(--accent-ink);
  }

  .sector-square-card strong {
    font-size: 10.5px;
    line-height: 1.25;
    font-weight: 700;
  }

  .sector-square-card.selected strong {
    color: var(--accent);
  }

  .prefs-accordion {
    background: var(--surface-card);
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
    gap: 2px;
  }

  .prefs-accordion summary strong {
    font-size: 11.5px;
    color: var(--ink-primary);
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
    padding: 8px 0 4px;
  }

  .range-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11px;
    color: var(--ink-secondary);
    margin-bottom: 4px;
  }

  .font-preset-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 7px;
  }

  .font-preset-card {
    display: flex;
    flex-direction: column;
    gap: 2px;
    text-align: left;
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    border: 1.5px solid var(--border-card);
    background: var(--surface-card-strong);
    transition: border-color 0.15s ease, background 0.15s ease;
  }

  .font-preset-card strong {
    font-size: 11px;
    color: var(--ink-primary);
  }

  .font-preset-card small {
    font-size: 9px;
    color: var(--ink-muted);
  }

  .font-preset-card.selected {
    border-color: var(--accent);
    background: var(--accent-soft);
  }

  .onboarding-pos-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 7px;
  }

  .onboarding-pos-btn {
    padding: 8px 9px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-control);
    background: var(--surface-card-strong);
    color: var(--ink-primary);
    font-size: 10.5px;
    font-weight: 600;
  }

  .onboarding-pos-btn.selected {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: var(--accent);
  }

  .onboarding-slots-row {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
    margin-top: 8px;
  }

  .onboarding-slot-chip {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    padding: 7px 6px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-card);
    background: var(--surface-card-strong);
    color: var(--ink-primary);
  }

  .onboarding-slot-chip strong {
    font-size: 10.5px;
  }

  .onboarding-slot-chip small {
    font-size: 9px;
    color: var(--ink-muted);
  }

  .onboarding-slot-chip.selected {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: var(--accent);
  }

  .prefs-footer-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    padding-top: 2px;
  }

  @media (max-width: 380px) {
    .sector-square-grid,
    .font-preset-grid {
      grid-template-columns: 1fr;
    }

    .sector-square-card {
      aspect-ratio: auto;
      flex-direction: row;
      justify-content: flex-start;
      text-align: left;
      padding: 10px 12px;
    }
  }
</style>
