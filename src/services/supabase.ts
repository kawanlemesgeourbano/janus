// Layer 4 bridge: Supabase authentication client & session helpers.
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';

export type AuthUser = {
  id: string;
  email: string;
  displayName: string;
};

const rawUrl = (import.meta.env?.VITE_SUPABASE_URL ?? '').trim();
const rawKey = (import.meta.env?.VITE_SUPABASE_PUBLISHABLE_KEY ?? '').trim();

export const isSupabaseConfigured = Boolean(rawUrl && rawKey);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(rawUrl, rawKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        storageKey: 'janus.supabase.auth'
      }
    })
  : null;

function mapUser(user: User | null | undefined): AuthUser | null {
  if (!user) return null;
  const metaName =
    typeof user.user_metadata?.display_name === 'string'
      ? user.user_metadata.display_name
      : typeof user.user_metadata?.full_name === 'string'
        ? user.user_metadata.full_name
        : '';
  return {
    id: user.id,
    email: user.email ?? '',
    displayName: metaName.trim() || (user.email ? user.email.split('@')[0] : '')
  };
}

export function translateAuthError(message: string): string {
  const lower = (message || '').toLowerCase();
  if (lower.includes('invalid login credentials') || lower.includes('invalid_credentials')) {
    return 'E-mail ou senha incorretos. Confira os dados e tente novamente.';
  }
  if (lower.includes('email not confirmed')) {
    return 'Confirme seu e-mail antes de entrar (verifique sua caixa de entrada ou spam).';
  }
  if (lower.includes('user already registered') || lower.includes('already been registered')) {
    return 'Este e-mail já possui uma conta cadastrada. Tente entrar com sua senha.';
  }
  if (lower.includes('password should be at least') || lower.includes('weak password')) {
    return 'A senha deve ter pelo menos 6 caracteres.';
  }
  if (lower.includes('unable to validate email') || lower.includes('invalid email')) {
    return 'Informe um endereço de e-mail válido.';
  }
  if (lower.includes('rate limit') || lower.includes('too many requests')) {
    return 'Muitas tentativas em sequência. Aguarde alguns instantes e tente novamente.';
  }
  if (lower.includes('failed to fetch') || lower.includes('network') || lower.includes('fetch')) {
    return 'Sem conexão com o servidor de login. Verifique sua internet ou continue com conta local.';
  }
  return message || 'Não foi possível concluir a autenticação.';
}

export const supabaseService = {
  isConfigured: isSupabaseConfigured,

  async getSession(): Promise<AuthUser | null> {
    if (!supabase) return null;
    try {
      const { data, error } = await supabase.auth.getSession();
      if (error) return null;
      return mapUser(data.session?.user);
    } catch {
      return null;
    }
  },

  async signInWithEmail(email: string, password: string): Promise<AuthUser> {
    if (!supabase) {
      throw Error('Serviço de login não configurado neste ambiente. Use conta local ou configure o arquivo .env.');
    }
    const cleanEmail = email.trim();
    if (!cleanEmail || !password) {
      throw Error('Preencha e-mail e senha para entrar.');
    }
    const { data, error } = await supabase.auth.signInWithPassword({
      email: cleanEmail,
      password
    });
    if (error) {
      throw Error(translateAuthError(error.message));
    }
    const mapped = mapUser(data.user);
    if (!mapped) {
      throw Error('Não foi possível obter os dados da sessão.');
    }
    return mapped;
  },

  async signUpWithEmail(
    email: string,
    password: string,
    displayName?: string
  ): Promise<{ user: AuthUser | null; needsConfirmation: boolean }> {
    if (!supabase) {
      throw Error('Serviço de login não configurado neste ambiente. Use conta local ou configure o arquivo .env.');
    }
    const cleanEmail = email.trim();
    if (!cleanEmail || !password) {
      throw Error('Preencha e-mail e senha para criar a conta.');
    }
    if (password.length < 6) {
      throw Error('A senha deve ter pelo menos 6 caracteres.');
    }
    const { data, error } = await supabase.auth.signUp({
      email: cleanEmail,
      password,
      options: displayName?.trim()
        ? { data: { display_name: displayName.trim().slice(0, 100) } }
        : undefined
    });
    if (error) {
      throw Error(translateAuthError(error.message));
    }
    const mapped = mapUser(data.user);
    const needsConfirmation = !data.session;
    return { user: mapped, needsConfirmation };
  },

  async resetPassword(email: string): Promise<void> {
    if (!supabase) {
      throw Error('Serviço de login não configurado neste ambiente. Use conta local ou configure o arquivo .env.');
    }
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      throw Error('Informe o e-mail da sua conta para recuperar a senha.');
    }
    const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail);
    if (error) {
      throw Error(translateAuthError(error.message));
    }
  },

  async resendConfirmation(email: string): Promise<void> {
    if (!supabase) {
      throw Error('Serviço de login não configurado neste ambiente.');
    }
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      throw Error('Informe seu e-mail para reenviar a confirmação.');
    }
    const { error } = await supabase.auth.resend({ type: 'signup', email: cleanEmail });
    if (error) {
      throw Error(translateAuthError(error.message));
    }
  },

  async signOut(): Promise<void> {
    if (!supabase) return;
    await supabase.auth.signOut().catch(() => {});
  },

  onAuthChange(cb: (user: AuthUser | null) => void): () => void {
    if (!supabase) return () => {};
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      cb(mapUser(session?.user));
    });
    return () => data.subscription.unsubscribe();
  }
};
