import { tauriService, type UpdateStatus } from './tauri';

export type UpdaterViewState = {
  automatic: boolean;
  ready: boolean;
  busy: boolean;
  message: string;
  supported: boolean;
};

export function createUpdaterController(onUpdate: (state: UpdaterViewState) => void) {
  let state: UpdaterViewState = {
    automatic: true,
    ready: false,
    busy: false,
    message: tauriService.isNative ? 'Preparando o atualizador…' : 'Atualizações disponíveis no aplicativo Windows.',
    supported: tauriService.isNative
  };

  const emit = () => onUpdate({ ...state });

  const applyStatus = (payload: UpdateStatus) => {
    state = {
      ...state,
      automatic: payload.automatic,
      ready: payload.ready,
      message: payload.message
    };
    emit();
  };

  async function init() {
    emit();
    if (!tauriService.isNative) return;
    await tauriService.listenUpdate(applyStatus);
    try {
      applyStatus(await tauriService.updateStatus());
      // The UI has rendered successfully. Network requests must never gate health reporting.
      await tauriService.updateHealthy();
      void check(false);
    } catch {
      state = {
        ...state,
        message: 'Não foi possível acessar a pasta de atualização. A cópia local continua disponível.'
      };
      emit();
    }
  }

  async function check(force: boolean) {
    if (!tauriService.isNative || state.busy) return;
    state = { ...state, busy: true, message: 'Verificando atualizações…' };
    emit();
    try {
      applyStatus(await tauriService.updateCheck(force));
    } catch (error) {
      state = { ...state, message: String(error) };
      emit();
    } finally {
      state = { ...state, busy: false };
      emit();
    }
  }

  async function setAutomatic(enabled: boolean) {
    if (!tauriService.isNative || state.busy) return;
    try {
      applyStatus(await tauriService.updateAutomatic(enabled));
    } catch (error) {
      state = { ...state, automatic: !enabled, message: String(error) };
      emit();
    }
  }

  async function apply(beforeClose: () => Promise<void>) {
    if (!tauriService.isNative || state.busy) return;
    state = { ...state, busy: true };
    emit();
    try {
      await beforeClose();
      await tauriService.updateApply();
      await tauriService.closeWindow();
    } catch (error) {
      state = { ...state, busy: false, message: String(error) };
      emit();
    }
  }

  return { init, check, setAutomatic, apply };
}
