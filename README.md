# Janus

Assistente portátil para Windows: consulta de divergências e parâmetros, atalhos globais, cópia e colagem, importação de PDF e conversa opcional com agentes de IA.

## Baixar Janus

[**⬇ Baixar Janus para Windows — portátil (.zip)**](https://github.com/kawanlemesgeourbano/janus/releases/download/v1.0a.9/Janus-Windows-portatil.zip)

Extraia o ZIP em uma pasta onde você possa salvar arquivos e abra **Janus.exe**. Sem instalador e sem execução como administrador. Windows de 64 bits com Microsoft Edge WebView2 disponível. Os arquivos de licença e avisos ficam ocultos para manter apenas `Janus.exe` visível.

O programa começa sem projetos cadastrados. Quem usa 1.0a precisa fechar o Janus e substituir o executável uma vez. Os dados locais são mantidos automaticamente em `%LOCALAPPDATA%\Janus\dados` (sem precisar de administrador). Depois, o atualizador verifica novas versões ao abrir, baixa o pacote assinado e aplica ao fechar. Aguarde alguns segundos antes de abrir novamente.

[Detalhes do download e verificação SHA-256](https://github.com/kawanlemesgeourbano/janus/releases/tag/v1.0a.9). Esta é uma versão alpha.

## Painel clássico

<img src="docs/images/painel-classico.png" alt="Painel clássico do Janus com controles de Plugins e configurações no topo" width="330">

Interface reconstruída em Svelte 5 em 4 camadas, totalmente responsiva (com modo compacto, janela redimensionável e maximização), cantos arredondados ou quadrados em **Configurações → Janela**, seleção de setor na tela inicial (**Produção**, **Controle de Qualidade**, **Atendimento Externo** ou **Gerência**), grupos de divergência recolhíveis/expansíveis e centralização automática do nome quando o personagem é ocultado.

O Janus ganhou novas expressões, animações de estado (`sleeping`, `scanning`, `focused`, `dizzy`, `annoyed`, `shy`, `proud`, `idea`, `glitch`) e efeitos sonoros sintetizados no próprio aplicativo. A opção **Sons do Janus** controla todos os efeitos. Ao sair do mouse, recolhe na posição habitual; ao voltar, expande. O alfinete mantém sobre outras janelas e **Configurações → Janela → Recolher automaticamente** controla esse comportamento separadamente.

Plugins+ agora inclui sistema modular declarativo (`interface.theme` e `workspace.panel`) além do **Menu circular** reconstruído e do plugin opcional **Fontes**. Downloads oficiais mantêm a validação de assinatura. Quando um pacote de atualização estiver pronto, **Atualizar e reabrir** fecha, aplica, valida e abre o programa novamente.

## Fontes · plugin opcional

<img src="docs/images/fontes.png" alt="Aba Fontes com seletores para título, subtítulo e texto corrido" width="300">

Em **Plugins+ → Fontes → Baixar**, a aba **Fontes** aparece nas configurações. Selecione um arquivo para títulos, outro para subtítulos e outro para texto corrido. Os formatos aceitos são TTF, OTF, WOFF e WOFF2, até 10 MB por arquivo.

As fontes ficam salvas junto ao Janus e se aplicam a todos os projetos. **Restaurar padrão** desfaz uma escolha. Desativar o plugin recupera as fontes padrão sem perder as escolhas; remover exclui as fontes salvas por ele. Os arquivos escolhidos ficam somente no computador.

[Como usar o plugin de fontes](plugins/fontes/README.md)

## Menu circular · plugin opcional

<img src="docs/images/menu-circular.png" alt="Prévia do menu circular opcional do Janus" width="300">

No Janus, abra **Plugins+ → Menu circular → Baixar plugin → Ativar**. O menu circular e os seletores de cópia passam a usar setores ao redor do centro, com navegação por mouse e teclado. Todas as funções permanecem no círculo ampliado, incluindo chat e configurações. Os setores exibem apenas ícones e títulos em negrito, surgem ao passar o mouse e recolhem ao sair, mesmo com o alfinete ativo. Ao escolher uma função, as demais opções desaparecem. O fechamento e o alfinete ficam no próprio círculo.

Use **Plugins+ → Desativar** para voltar ao painel original, ou **Remover** para excluir o pacote. Trocar o projeto ativo não altera a ativação do plugin. O download é separado do executável e não é obrigatório.

[Conheça o plugin no GitHub](plugins/menu-circular/README.md) · [Formato e funcionamento](docs/PLUGINS.md)

## Criar plugins e contribuir

O [Guia para desenvolvedores e modelos de IA](docs/CRIAR-PLUGINS.md) reúne tecnologias, arquitetura, contratos, limites, exemplos e um pedido pronto para enviar a uma IA. O arquivo é autossuficiente para criar um layout importável e explica quando uma função nova precisa de suporte no código do Janus.

[Baixar o guia em Markdown](https://raw.githubusercontent.com/kawanlemesgeourbano/janus/main/docs/CRIAR-PLUGINS.md) · [Como contribuir pelo GitHub](CONTRIBUTING.md) · [Exemplo de layout importável](plugins/examples/menu-azul.json)

Valide um descritor antes de importar: `node scripts/validate-plugin.mjs plugins/examples/menu-azul.json`. O comando usa os validadores do aplicativo e não exige chave privada. O Janus ainda não carrega código externo arbitrário; o guia distingue personalização declarativa e novas capacidades implementadas no host.

## Dados dos projetos

Esta distribuição começa vazia. Não inclui projetos, critérios de contratos, documentos de clientes nem credenciais. Use **+** para cadastrar um projeto ou importar seu PDF. Revise os textos e orientações extraídos antes de utilizá-los.

Projetos e preferências ficam localmente em `%LOCALAPPDATA%\Janus\dados\preferencias.json` (sem precisar de administrador), com migração automática da antiga pasta `dados` ao lado do executável. Essa pasta não deve ser publicada. Chaves de IA ficam no Gerenciador de Credenciais do Windows. O envio de contexto ao provedor é opcional no chat.

## Desenvolvimento

Pré-requisitos de desenvolvimento: Node.js LTS, Rust estável e ferramentas de compilação do Tauri para Windows.

```sh
npm ci
npm test
npm run build
npm run tauri build -- --no-bundle
```

O executável fica em `src-tauri/target/release/janus.exe`. Distribua somente o executável e os avisos de licença, sem preferências de testes. O usuário não precisa de instalador nem privilégios de administrador para uso normal em uma pasta gravável. WebView2 precisa estar disponível no Windows.

## Recursos e evolução

Personagem geométrico próprio em `src/modules/avatar/avatar.ts`, sons sintetizados em `src/modules/avatar/sound.ts`. Os recursos restritos do Coucou não estão incluídos. Logos Janus e GI fornecidas pelo responsável pelo projeto. Fontes com licenças em `public/fonts`.

O [atualizador portátil](docs/UPDATES.md) está disponível a partir de 1.0a.1. Configurações > Geral permite verificar agora ou desativar a busca automática. Plugins+ oferece [plugins opcionais de interface](docs/PLUGINS.md). Outros tipos de integração continuam em planejamento.

Base de código: Coucou, de Louis Raillé, sob MIT; aviso preservado em `LICENSE-COUCOU`. Consulte [os créditos](CREDITS.md) e [as condições dos recursos](LICENSE-ASSETS.md).

O download inclui os avisos de licença do código original, das fontes e das bibliotecas em `THIRD-PARTY-NOTICES.txt`. Retirar os recursos gráficos do Coucou não elimina a atribuição devida ao código que serviu de base.
