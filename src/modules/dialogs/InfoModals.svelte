<script lang="ts">
  import Modal from '../../components/common/Modal.svelte';
  import { projectLabel } from '../../models/project-ui.mjs';
  import { APP_VERSION } from '../../app/config';
  import { activeCity, activeModal, guidanceMenuData } from '../../app/state';
</script>

<!-- Category Guidance Modal -->
<Modal
  open={$activeModal === 'guidance-menu'}
  id="guidance-menu"
  eyebrow="ORIENTAÇÕES DA CATEGORIA"
  title={$guidanceMenuData.title}
  closeLabel="Fechar orientações"
  maxWidth="390px"
  onclose={() => activeModal.set(null)}
>
  <div class="guidance-text" style="padding:2px 0;">
    {#each $guidanceMenuData.text.split('\n').filter((line) => line.trim()) as line, i (i)}
      <p class="guidance-line">{line}</p>
    {/each}
  </div>
</Modal>

<!-- Document Guide Modal -->
<Modal
  open={$activeModal === 'document-guide'}
  id="guide"
  eyebrow="ORIENTAÇÕES DO DOCUMENTO"
  title={projectLabel($activeCity.name)}
  closeLabel="Fechar orientações do documento"
  maxWidth="480px"
  onclose={() => activeModal.set(null)}
>
  <p class="small" style="margin:0 0 10px;">
    Texto extraído do PDF fornecido. As orientações ficam disponíveis para consulta; não executam ações no sistema.
  </p>
  <pre style="max-height:58vh;">{$activeCity.documentText || ''}</pre>
</Modal>

<!-- About Modal -->
<Modal
  open={$activeModal === 'about'}
  id="info"
  eyebrow="GI GEOTECNOLOGIA"
  title={`Janus ${APP_VERSION}`}
  closeLabel="Fechar informações"
  maxWidth="460px"
  onclose={() => activeModal.set(null)}
>
  <p style="font-size:12px;line-height:1.85;color:var(--ink-secondary);margin:0 0 12px;">
    O Janus é um assistente corporativo desenvolvido para otimizar e modernizar o fluxo de trabalho nos setores de
    cadastramento imobiliário da GI Geotecnologia. Projetado como uma solução centralizada, o software acelera o
    tratamento de divergências e agiliza a consulta de parâmetros, operando em conjunto com agentes inteligentes que
    automatizam e dão suporte à execução das demandas operacionais.
  </p>
  <p class="small" style="border-top:1px solid var(--border-subtle);padding-top:10px;margin-bottom:10px;">
    Plugins+ permite baixar, ativar e desativar extensões como o Menu circular e Fontes.
  </p>
  <details class="editor-guidance" style="margin-top:0;">
    <summary>Créditos e informações da versão</summary>
    <p class="small">
      Personagem geométrico e sons sintetizados próprios do Janus. Código derivado do Coucou de Louis Raillé, sob licença MIT.
    </p>
    <p class="small">
      Fonte do projeto ativo: {$activeCity.source || 'Nenhum projeto'}. Nenhuma regra de outro projeto é aplicada automaticamente.
    </p>
    <p class="small">
      Preferências, projetos e plugins ficam em %LOCALAPPDATA%\Janus\dados (sem precisar de administrador). As conexões de IA ficam no Gerenciador de Credenciais do Windows.
    </p>
  </details>
</Modal>
