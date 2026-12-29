# Plugin JanusAI

Plugin oficial de inteligência geoespacial para o **Janus**, baseado no framework [GeoAgent](https://github.com/opengeos/GeoAgent) da OpenGeo (licença MIT).

## Contrato

- `schema`: `1`
- `id`: `janus-ai`
- `kind`: `agent.geospatial`
- `permissions`: `["agent.geospatial", "service.local"]`

## Isolamento e segurança

- Estado, configurações e ambiente virtual Python isolado ficam em `dados/plugins/janus-ai/` (independentes do projeto ativo).
- O serviço Python roda em processo separado em loopback (`127.0.0.1`) com porta efêmera e autenticação por token de sessão gerado pelo backend Rust.
- Credenciais de LLM ficam protegidas no cofre do sistema operacional (`ai.rs` / Windows Credential Manager) e nunca são expostas ao frontend ou gravadas em arquivos do plugin.
- Permissão inicial é somente leitura (`read_only`); operações de exportação ou alteração exigem confirmação explícita.
- Quando desativado, o Janus retorna automaticamente ao chat leve padrão (`ChatView.svelte`) e encerra o processo auxiliar Python.
