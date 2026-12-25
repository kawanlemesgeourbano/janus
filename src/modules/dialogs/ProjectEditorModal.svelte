<script lang="ts">
  import Modal from '../../components/common/Modal.svelte';
  import Button from '../../components/common/Button.svelte';
  import { parseDivergencePages } from '../../models/import-model.mjs';
  import { parseGuidance, parameterTitles } from '../../models/guidance.mjs';
  import { findGuidanceNote, validProject } from '../../models/project-ui.mjs';
  import { categoryGroups } from '../../models/categories.mjs';
  import { normalize } from '../../models/model.mjs';
  import type { City, Guidance } from '../../app/config';
  import {
    activeCity,
    activeModal,
    catalog,
    chatOpen,
    clearGuidanceCache,
    configureAppShortcuts,
    getGuidanceForCity,
    notify,
    prefs,
    projectEditorMode,
    reactMascot,
    setMascotActivity,
    updatePrefs
  } from '../../app/state';
  import { resetProjectFilters, setPdfBusy } from '../../app/navigation';

  type DraftItem = { category: string; text: string; page?: number; include: boolean };

  let open = $derived($activeModal === 'project-editor');
  let editingId = $state<string | null>(null);
  let cityName = $state('');
  let projectSource = $state('Cadastro manual');
  let currentSourceNote = $state('');
  let draftItems = $state<DraftItem[]>([]);
  let draftGuidance = $state<Guidance>({ parameters: [], notes: {} });
  let draftDocumentText = $state('');
  let draftPages = $state<string[]>([]);
  let pdfBusy = $state(false);
  let pdfFailed = $state(false);
  let readProgress = $state('');
  let importError = $state('');
  let fileInput: HTMLInputElement | undefined = $state();

  let noteCategories = $derived([
    ...new Set(draftItems.filter((i) => i.include).map((i) => i.category.trim()).filter(Boolean))
  ]);

  $effect(() => {
    if (open) {
      const edit = $projectEditorMode.edit && $catalog.length > 0;
      const current = edit ? $activeCity : null;
      editingId = current?.id || null;
      cityName = current?.name || '';
      projectSource = current?.source || 'Cadastro manual';
      currentSourceNote = current
        ? `Base atual: ${current.source}. Para substituir, selecione outro PDF abaixo.`
        : 'Você pode começar pelo PDF ou cadastrar os dados manualmente.';
      draftItems = current ? current.items.map((i) => ({ ...i, include: true })) : [];
      draftGuidance = structuredClone(
        current
          ? getGuidanceForCity(current)
          : { parameters: parameterTitles.map((title: string) => ({ title, text: '' })), notes: {} }
      );
      draftDocumentText = current?.documentText || '';
      draftPages = [];
      pdfFailed = false;
      readProgress = '';
      importError = '';
      if (fileInput) fileInput.value = '';
    }
  });

  function closeModal() {
    if (!pdfBusy) activeModal.set(null);
  }

  async function handlePdfChange(e: Event) {
    const file = (e.currentTarget as HTMLInputElement).files?.[0];
    if (!file) return;
    pdfBusy = true;
    setPdfBusy(true);
    pdfFailed = false;
    importError = '';
    readProgress = 'Lendo o PDF neste computador…';
    setMascotActivity('scanning', 'scan');

    try {
      // Lazy-load heavy pdfjs-dist bundle only when actually importing a PDF.
      const { readPdf } = await import('../../models/pdf');
      const pages = await readPdf(file);
      draftPages = pages;
      projectSource = file.name;
      draftItems = (parseDivergencePages(pages) as Omit<DraftItem, 'include'>[]).map((i) => ({ ...i, include: true }));
      draftGuidance = parseGuidance(pages) as Guidance;
      draftDocumentText = pages.join('\n\n').slice(0, 500000);
      readProgress = `${pages.length} página(s) lida(s) localmente. Revise os textos abaixo.`;
      if (!draftItems.length) {
        importError =
          'Não reconheci um projeto com divergências numeradas. Consulte o texto extraído e adicione as divergências manualmente.';
      } else {
        reactMascot('proud', 'proud');
      }
    } catch (err) {
      pdfFailed = true;
      draftItems = [];
      draftPages = [];
      draftDocumentText = '';
      importError = (err as Error).message;
      readProgress = 'Importação não concluída.';
      reactMascot('glitch', 'glitch');
    } finally {
      pdfBusy = false;
      setPdfBusy(false);
      setMascotActivity($chatOpen ? 'listening' : 'idle');
    }
  }

  function resetManual() {
    if (pdfBusy) return;
    pdfFailed = false;
    draftPages = [];
    draftDocumentText = '';
    draftItems = [];
    projectSource = 'Cadastro manual';
    draftGuidance = { parameters: parameterTitles.map((title: string) => ({ title, text: '' })), notes: {} };
    importError = '';
    readProgress = 'Cadastro manual selecionado.';
    if (fileInput) fileInput.value = '';
  }

  function addTextRow() {
    if (draftItems.length >= 500) return;
    draftItems = [...draftItems, { category: '', text: '', include: true }];
  }

  function addParameterRow() {
    if (draftGuidance.parameters.length >= 100) return;
    draftGuidance = {
      ...draftGuidance,
      parameters: [...draftGuidance.parameters, { title: 'Novo parâmetro', text: '' }]
    };
  }

  function removeParameterRow(index: number) {
    draftGuidance = {
      ...draftGuidance,
      parameters: draftGuidance.parameters.filter((_, i) => i !== index)
    };
  }

  async function saveProject() {
    if (pdfBusy) return;
    const name = cityName.trim();
    const included = draftItems.filter((i) => i.include);

    if (!name) {
      importError = 'Informe o nome do projeto.';
      return;
    }
    if ($catalog.some((c) => c.id !== editingId && c.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      importError = 'Já existe um projeto com este nome. Use um nome que identifique este projeto.';
      return;
    }
    if (draftGuidance.parameters.some((p) => p.text.trim() && !p.title.trim())) {
      importError = 'Informe um título para cada parâmetro preenchido.';
      return;
    }
    if (pdfFailed) {
      importError = 'Escolha outro PDF ou selecione cadastro manual.';
      return;
    }
    if (included.some((i) => !i.category.trim() || !i.text.trim())) {
      importError = 'Preencha categoria e descrição dos textos incluídos.';
      return;
    }
    if (draftPages.length && !included.length) {
      importError = 'Inclua ao menos uma divergência revisada antes de ativar o PDF.';
      return;
    }
    if (!editingId && $prefs.customCities.length >= 50) {
      importError = 'Limite de 50 projetos pessoais atingido.';
      return;
    }

    const plainGuidance = $state.snapshot(draftGuidance);
    const id =
      editingId ||
      (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `proj-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

    const entry: City = {
      id,
      name,
      source: projectSource.trim() || 'Cadastro manual',
      items: included.map((i, idx) => ({
        key: 'custom-' + idx,
        category: i.category.trim(),
        text: i.text.trim()
      })),
      documentText: draftDocumentText,
      guidance: structuredClone(plainGuidance)
    };

    if (!validProject(entry)) {
      importError = 'Revise os dados: algum campo excede os limites do projeto.';
      return;
    }

    clearGuidanceCache(entry.id);
    catalog.update((list) => {
      const idx = list.findIndex((c) => c.id === entry.id);
      if (idx >= 0) {
        const copy = [...list];
        copy[idx] = entry;
        return copy;
      }
      return [...list, entry];
    });

    updatePrefs((p) => {
      p.customCities = [...p.customCities.filter((c) => c.id !== entry.id), entry];
      p.city = entry.id;
    });

    resetProjectFilters();
    await configureAppShortcuts();
    activeModal.set(null);
    reactMascot('proud', 'proud');
    notify(`${name}: projeto ${editingId ? 'atualizado' : 'ativado'} com ${categoryGroups(entry.items).length} divergências.`);
  }
</script>

<Modal
  {open}
  id="city-editor"
  eyebrow={editingId ? 'EDITAR PROJETO' : 'NOVO PROJETO'}
  title={editingId ? 'Editar projeto' : 'Adicionar projeto'}
  closeLabel="Fechar cadastro de projeto"
  canDismiss={!pdfBusy}
  maxWidth="480px"
  onclose={closeModal}
>
  <label class="field-label" style="margin-top:0;" for="city-name">NOME DO PROJETO</label>
  <input id="city-name" maxlength="100" placeholder="Nome do seu projeto" bind:value={cityName} />

  <label class="field-label" for="project-source">FONTE / DOCUMENTO DE REFERÊNCIA</label>
  <input id="project-source" maxlength="200" bind:value={projectSource} />
  <p class="small">{currentSourceNote}</p>

  <label class="field-label" for="city-pdf">PDF COM AS DIVERGÊNCIAS (OPCIONAL)</label>
  <input
    bind:this={fileInput}
    id="city-pdf"
    type="file"
    accept="application/pdf,.pdf"
    disabled={pdfBusy}
    onchange={(e) => void handlePdfChange(e)}
  />
  <p class="small">
    O arquivo é lido localmente, sem IA. Escolher outro PDF substitui as sugestões, parâmetros e orientações deste rascunho.
  </p>

  {#if readProgress}
    <p class="small" role="status" style="color:var(--success);font-weight:600;">{readProgress}</p>
  {/if}

  {#if draftDocumentText}
    <details class="editor-guidance">
      <summary>Conferir o texto original extraído</summary>
      <pre style="margin-top:8px;">{draftDocumentText}</pre>
    </details>
  {/if}

  <p class="small">
    {draftItems.length} texto(s) para revisar. Edite ou desmarque os que não forem divergências.
  </p>

  <div style="max-height:240px;overflow-y:auto;">
    {#each draftItems as item, index (index)}
      <div class="draft-row">
        <label style="font-size:10.5px;display:flex;align-items:center;gap:6px;">
          <input type="checkbox" bind:checked={item.include} />
          Incluir texto {index + 1}{item.page ? ` · página ${item.page}` : ''}
        </label>
        <input
          maxlength="120"
          placeholder="Categoria"
          aria-label={`Categoria do texto ${index + 1}`}
          bind:value={item.category}
        />
        <textarea
          rows="2"
          maxlength="4000"
          aria-label={`Descrição do texto ${index + 1}`}
          bind:value={item.text}
        ></textarea>
      </div>
    {/each}
  </div>

  <div class="position-buttons">
    <Button variant="secondary" disabled={pdfBusy} onclick={addTextRow}>+ Adicionar texto</Button>
    <Button variant="secondary" disabled={pdfBusy} onclick={resetManual}>Começar sem PDF</Button>
  </div>

  <details class="editor-guidance">
    <summary>Editar parâmetros ({draftGuidance.parameters.length})</summary>
    {#each draftGuidance.parameters as section, index (index)}
      <div class="editor-parameter">
        <input
          maxlength="200"
          aria-label={`Título do parâmetro ${index + 1}`}
          bind:value={section.title}
        />
        <textarea
          rows="4"
          maxlength="50000"
          aria-label={`Conteúdo do parâmetro ${index + 1}`}
          bind:value={section.text}
        ></textarea>
        <Button variant="ghost" style="align-self:flex-start;color:var(--danger);" onclick={() => removeParameterRow(index)}>
          Remover parâmetro
        </Button>
      </div>
    {/each}
    <Button variant="ghost" style="margin-top:6px;" onclick={addParameterRow}>+ Adicionar parâmetro</Button>
  </details>

  <details class="editor-guidance">
    <summary>Editar orientações das divergências ({noteCategories.length})</summary>
    {#if !noteCategories.length}
      <p class="small">Cadastre as divergências para editar as orientações de cada categoria.</p>
    {:else}
      {#each noteCategories as name (name)}
        <label class="field-label" style="text-transform:none;letter-spacing:0;font-size:11px;">
          {name}
          <textarea
            rows="3"
            maxlength="20000"
            placeholder="Orientações desta divergência"
            value={findGuidanceNote(draftGuidance.notes, name) || ''}
            oninput={(e) => {
              draftGuidance.notes[normalize(name)] = (e.currentTarget as HTMLTextAreaElement).value;
            }}
          ></textarea>
        </label>
      {/each}
    {/if}
  </details>

  {#if importError}
    <p class="error" role="alert">{importError}</p>
  {/if}

  <div style="margin-top:14px;">
    <Button variant="primary" disabled={pdfBusy} onclick={() => void saveProject()}>
      {editingId ? 'Salvar alterações' : 'Salvar e ativar projeto'}
    </Button>
  </div>
</Modal>
