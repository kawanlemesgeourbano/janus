# Janus QGIS Bridge

Adaptador auxiliar leve em Python puro (PyQGIS/Qt) para conectar uma sessão aberta do **QGIS Desktop** ao plugin **JanusAI**.

## Características

- **Zero dependências externas:** não instala pacotes no Python do QGIS e não interfere em outros plugins.
- **Comunicação local autenticada:** escuta apenas em `127.0.0.1` em porta efêmera com token aleatório de 256 bits (`~/.janus_qgis_bridge.json`).
- **Somente leitura controlada:** expõe `/health`, `/layers`, `/layer` e `/layer/geojson`; nunca executa scripts Python arbitrários.

## Instalação

Use o botão **Instalar ponte QGIS** na aba **Projeto & QGIS** da Central **JanusAI** (instala automaticamente no perfil padrão do usuário sem privilégios de administrador), ou copie esta pasta para:

- **Windows:** `%APPDATA%\QGIS\QGIS3\profiles\default\python\plugins\janus_qgis_bridge`
- **Linux:** `~/.local/share/QGIS/QGIS3/profiles/default/python/plugins/janus_qgis_bridge`

Em seguida, ative **Janus QGIS Bridge** em *Complementos → Gerenciar e Instalar Complementos* no QGIS.
