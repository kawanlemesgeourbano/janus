# JanusAI — Central de Agentes Geoespaciais

O **JanusAI** é um plugin oficial do Janus baseado no framework [GeoAgent](https://github.com/opengeos/GeoAgent) (OpenGeo, licença MIT), estruturado como um ambiente de trabalho geoespacial integrado ao ecossistema de plugins do aplicativo.

---

## 1. Arquitetura de Processos

O JanusAI **não** executa Python dentro do WebView2 nem relaxa a política CSP do Janus. Toda a comunicação atravessa o backend Tauri/Rust como host de confiança:

```text
Janus Frontend (Svelte 5 / WebView2)
  │  IPC Tauri tipado (src/services/tauri.ts)
  ▼
Backend Tauri / Rust (src-tauri/src/janus_ai.rs + ai.rs + qgis.rs)
  │  HTTP Loopback 127.0.0.1:<porta_efêmera> + X-Janus-Token (256 bits)
  ▼
Serviço Python JanusAI (python/janus_ai_service/, venv isolado)
  ├── Orquestrador GeoAgent (Strands SDK) + adaptador multiproveedor LLM
  ├── 9 ferramentas geoespaciais controladas (tools.py)
  ├── Trilha de auditoria JSONL sanitizada (audit.py)
  └── Cliente loopback opcional para QGIS (qgis_client.py)
        │  HTTP Loopback 127.0.0.1:<porta_efêmera> + X-Janus-Bridge-Token
        ▼
  QGIS Desktop (opcional) — Adaptador janus_qgis_bridge (PyQGIS puro)
```

---

## 2. Ciclo de Vida e Isolamento de Dados

- **Descritor oficial:** `plugins/janus-ai/plugin.json` (`schema: 1`, `id: "janus-ai"`, `kind: "agent.geospatial"`, `permissions: ["agent.geospatial", "service.local"]`).
- **Gerenciamento:** instalar, ativar, desativar e remover pela página **Plugins+**.
- **Fallback automático:** quando o JanusAI está desativado, o Janus restaura automaticamente o chat leve padrão (`ChatView.svelte`) e encerra o processo Python auxiliar.
- **Isolamento:** todos os dados ficam em `dados/plugins/janus-ai/` (fora dos projetos do usuário):
  - `plugin.json` e `state.json` — descritor e estado do plugin;
  - `config.json` — perfil de permissão, caminhos opcionais e timeout;
  - `venv/` — ambiente virtual Python 3.11+ isolado (não altera o Python do sistema nem do QGIS);
  - `logs/operations.jsonl` — trilha de auditoria sanitizada (chaves e tokens são substituídos por `[REDACTED]`);
  - `exports/` — arquivos exportados (os arquivos originais nunca são sobrescritos).
- **Prova de saúde do atualizador (`--janus-update-probe`):** o JanusAI permanece totalmente inerte durante o modo de verificação do atualizador.

---

## 3. Configuração de Modelos (Gemini e Multiprovedor)

O JanusAI reutiliza a configuração unificada de **Configurações → Agente IA** (`src-tauri/src/ai.rs`):

- **Provedores suportados:** Google Gemini (padrão inicial), OpenAI, Anthropic Claude e API compatível com Chat Completions (incluindo servidores locais em `127.0.0.1`).
- **Parâmetros configuráveis:** provedor, URL base, modelo, temperatura (`0.0`–`2.0`), máximo de tokens (`64`–`65536`) e botão **Testar**.
- **Segurança da credencial:** a chave API fica armazenada exclusivamente no cofre do sistema operacional (`keyring` / Gerenciador de Credenciais do Windows). Ela nunca é retornada ao WebView, nunca é gravada em `dados/plugins/janus-ai/` e nunca aparece em logs ou argumentos de linha de comando.

---

## 4. Ambiente Python e Dependências

1. Na aba **Projeto & QGIS** da Central JanusAI, clique em **Criar venv isolado** (usa `uv` se disponível, ou `python -m venv` com Python 3.11+).
2. Clique em **Instalar GeoAgent** para instalar `python/janus_ai_service/requirements.txt` (`GeoAgent[gemini]`, `geopandas`, `shapely`, `pyogrio`, `pyproj`, `pandas`) dentro do `venv` isolado.
3. Clique em **Iniciar serviço** para subir o sidecar local autenticado.

> O serviço também consegue inicializar e executar análises em **GeoJSON** e **CSV** mesmo antes da instalação das bibliotecas pesadas de GDAL/GeoPandas, sinalizando claramente o motor ativo na interface.

---

## 5. Integração Híbrida com o QGIS

- **Modo Independente (sem QGIS):** disponível sempre, operando diretamente sobre arquivos `.geojson`, `.gpkg`, `.shp`, `.fgb` e planilhas `.csv`.
- **Modo Conectado ao QGIS (`janus_qgis_bridge`):**
  1. Na aba **Projeto & QGIS**, clique em **Instalar ponte QGIS** (copia `qgis_plugin/janus_qgis_bridge/` para o perfil padrão do usuário sem exigir administrador).
  2. No QGIS, abra *Complementos → Gerenciar e Instalar Complementos* e ative **Janus QGIS Bridge**.
  3. O adaptador usa apenas PyQGIS/Qt (zero dependências externas), escuta somente em `127.0.0.1` com token de 256 bits e remove o arquivo de sessão ao fechar o QGIS.

---

## 6. Ferramentas Controladas e Segurança

A execução arbitrária de scripts Python (`run_pyqgis_script`, `eval`, `exec`, shell) é **bloqueada**. O agente utiliza apenas as 9 ferramentas tipadas:

| Ferramenta | Categoria | Permissão |
| :--- | :--- | :--- |
| `list_sources_and_layers` | QGIS / Projeto | Somente leitura |
| `inspect_layer_properties` | QGIS / Projeto | Somente leitura |
| `count_features` | Dados cadastrais | Somente leitura |
| `calculate_area_perimeter` | Cálculo de áreas | Somente leitura |
| `validate_geometries` | Geometrias | Somente leitura |
| `detect_overlaps` | Análise espacial | Somente leitura |
| `compare_attributes` | OCR e documentos | Somente leitura |
| `build_divergence_table` | Relatórios | Somente leitura |
| `export_results` | Conversão / Relatórios | **Confirmação obrigatória** (`export_safe` ou `write_guarded`) |

---

## 7. Checklist de Verificação Nativa (Windows + QGIS)

As verificações automatizadas (Python, Node, Svelte/Vite e `cargo test`) cobrem contrato, protocolo loopback, ferramentas geoespaciais e fallback de falhas. Em ambiente Windows com QGIS instalado, valide adicionalmente:

1. Instalar, ativar, desativar (confirmando retorno ao `ChatView` clássico e encerramento do processo Python no Gerenciador de Tarefas) e remover o plugin em **Plugins+**.
2. Configurar uma chave Gemini em **Configurações → Agente IA**, clicar em **Testar** e verificar que a chave não aparece em `dados/`.
3. Criar o `venv` isolado sem janela de console transitória e iniciar o sidecar Python.
4. Clicar em **Instalar ponte QGIS**, verificar o perfil ativo e o caminho reportado, **reiniciar o QGIS** (se estava aberto), ativar **Janus QGIS Bridge** em *Complementos → Gerenciar e Instalar Complementos* e confirmar a listagem de camadas do projeto aberto.
5. Executar **Auditar divergências** (inclusive em camadas contendo geometrias problemáticas), confirmar o isolamento por feição (auditoria parcial vs. completa), inspecionar a prévia cartográfica, filtrar registros e confirmar uma exportação em `dados/plugins/janus-ai/exports/`.

---

## 8. Diagnóstico, Estabilização Geoespacial e Descoberta da Ponte QGIS

### 8.1 Descoberta do complemento `janus_qgis_bridge` no QGIS
Durante os testes reais em Windows, foram identificadas e corrigidas as causas que impediam o complemento de aparecer no Gerenciador de Complementos do QGIS:

1. **`experimental=True` em `metadata.txt`:** por padrão, o QGIS desativa a opção *Mostrar também complementos experimentais*, ocultando silenciosamente plugins marcados como experimentais. O campo foi corrigido para `experimental=False` (com `qgisMinimumVersion=3.22` e `qgisMaximumVersion=4.99`).
2. **Perfil `default` fixo em código:** o instalador agora lê `%APPDATA%\QGIS\QGIS3\profiles\profiles.ini` (e `QGIS4` quando presente) para descobrir o `defaultProfile` efetivamente ativo e listar todos os perfis existentes, permitindo selecionar o perfil desejado na aba **Projeto & QGIS**.
3. **Verificação pós-instalação e `QGIS3.ini`:** a instalação é idempotente (não reescreve arquivos idênticos), valida em disco a presença de `__init__.py` (com `classFactory`), `bridge_plugin.py` e todos os campos obrigatórios de `metadata.txt`, além de ler `[PythonPlugins]` em `QGIS3.ini` para distinguir entre *instalado e desativado*, *instalado em outro perfil*, *metadados inválidos*, *versão incompatível* e *ativo*.
4. **Seis estados explícitos da ponte:**
   1. `qgis_not_installed` — QGIS não instalado.
   2. `qgis_closed` — QGIS instalado, mas fechado.
   3. `bridge_disabled` — QGIS aberto, mas adaptador não instalado ou desativado em `QGIS3.ini`.
   4. `bridge_unavailable` — Adaptador ativo, mas serviço loopback da ponte não respondeu.
   5. `connected` — Conexão estabelecida com projeto aberto.
   6. `standalone` — Modo independente em funcionamento.

### 8.2 Isolamento de erros geométricos por feição
- Antes de qualquer conversão para Shapely/GEOS, `_diagnose_geometry()` executa validação estrutural pura (nula, vazia, coordenadas não numéricas/NaN/Inf, anel com `< 4` pontos ou `< 3` vértices distintos, anel não fechado, auto-interseção e componentes individuais de `MultiPolygon`).
- Na leitura de GeoPackage/Shapefile/FlatGeobuf, caso `geopandas.read_file` lance exceção GEOS (como `IllegalArgumentException: Invalid number of points in LinearRing found 2`), o carregador aplica fallback tolerante por feição via `pyogrio.raw.read` + decodificação WKB isolada, preservando as feições válidas e registrando o erro da feição corrompida.
- `validate_geometries`, `calculate_area_perimeter`, `detect_overlaps`, `compare_attributes` e `build_divergence_table` isolam falhas em `feature_errors`, diferenciam `audit_status: "completa"` de `"parcial"` (`is_complete: false`) e **nunca** corrigem geometrias silenciosamente.

### 8.3 Diagnóstico Python e recomendação Python 3.12
- O endpoint `/health` (e `/diagnostics`) verifica individualmente `python`, `geoagent`, `strands`, `google-genai`, `shapely` (com versão GEOS), `geopandas`, `pyogrio` (com versão GDAL), `pyproj` e `pandas`, gravando o snapshot de versões em cada execução de ferramenta e em `operations.jsonl`.
- Versões pré-lançamento como Python 3.14+/3.15.x exibem alerta claro recomendando **Python 3.12** (com detecção automática de `py -3.12` / `python3.12` quando instalado), sem destruir ou recriar automaticamente o `venv` existente do usuário.

