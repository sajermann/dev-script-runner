# Dev Script Runner

O usuário fala português (Brasil) e não entende inglês: **toda mensagem a ele em pt-BR**, inclusive os avisos curtos
no meio do trabalho, as perguntas e os botões (só o código fica em inglês). Catálogo de módulos, índice das seções do doc
técnico, pastas de dados e nomes antigos: **`docs/map.md`** (ler só quando precisar).

## O que é

App desktop (Tauri 2, só Windows) para rodar os scripts de desenvolvimento de vários projetos sem abrir um terminal
para cada um. É "tipo um Docker para dev": dá play, o processo roda por baixo, a tela mostra se está rodando, dá para
parar e ver a saída.

- **Pacotes:** o usuário cadastra `package.json`; os scripts aparecem com play/stop. O gerenciador (npm, pnpm, yarn,
  bun) é escolhido pelo lockfile da pasta.
- **Comandos livres:** nome + pasta + comando (python, dotnet...), para o que não tem `package.json`.
- **Grupos:** juntam scripts e comandos (ex.: back + front de um projeto), sem limite. Play inicia todos, stop para
  todos, e a saída do grupo mostra todos juntos com prefixo colorido.
- **Terminal só leitura:** ninguém digita nele. `Ctrl+C` copia (nunca mata), `Ctrl+A` seleciona tudo, botão direito
  copia. Parar é só pelo botão.
- **Processo que morre por fora** (crash, outra ferramenta ou uma IA matou, porta ocupada) fica vermelho com código de
  saída e horário, pronto para dar play de novo. Estados: rodando, parado por você, terminou (código 0), morreu.
- **Abas no cabeçalho:** Terminal e package.json (ou Comando, nos comandos livres), que mostra o que foi lido, quando
  foi lido, o botão reler e o JSON formatado como no VS Code.

## Rodar

```powershell
npm install
npm run tauri dev     # janela em modo dev
npm run tauri build   # instalador em src-tauri/target/release/bundle/
```

Mudança no front recarrega só a página: os processos continuam, mas o texto antigo do terminal some. Mudança no Rust
recompila e **reinicia o app, o que para tudo o que estava rodando nele**. Avise o usuário antes, se ele estiver usando.

Para testar sem os projetos reais: `examples/demo-back` e `examples/demo-front` (`dev` simula servidor com processo
filho, `test` termina com 0, `broken` morre com código 1).

## Decisões que não são óbvias (não desfazer sem motivo)

- **Pseudo-terminal (ConPTY via `portable-pty`)**, não pipe: com pipe, Vite, jest etc. desligam cores e barras de
  progresso.
- **O ConPTY pergunta a posição do cursor (`ESC[6n`) ao iniciar e trava até receber a resposta.** Como o terminal é
  só leitura, o backend responde sozinho `ESC[1;1R` (`procs.rs`, thread de leitura). Sem isso o `cmd.exe` fica parado
  sem mostrar nada.
- **O comando vai num `.cmd` temporário** (`%TEMP%\dev-script-runner\`), não na linha de comando: o `portable-pty`
  escapa aspas no estilo C (`\"`), que o `cmd.exe` não entende. O arquivo começa com `chcp 65001` para aceitar
  caminhos com acento, e é apagado quando o processo termina.
- **Cada processo entra num Job Object** (`job.rs`) com `KILL_ON_JOB_CLOSE`: stop mata a árvore toda
  (cmd → npm → node → filhos), e fechar ou derrubar o app mata tudo. Quando o processo principal termina, o job
  também é morto, para não sobrar filho órfão segurando porta.
- **O Job Object não basta: rastreio por PID também** (`tree.rs`). Apps da Microsoft Store (o `python` do Python
  Install Manager, por exemplo) são iniciados pelo Windows no job do próprio pacote e escapam do nosso. Por isso, a
  cada segundo o app anota os descendentes de cada comando (PID + horário de criação, para nunca matar um PID
  reaproveitado) e mata essa lista no stop, quando o comando termina e ao fechar. A lista fica em
  `%TEMP%\dev-script-runner\running.json`: se o app for morto ou travar (o `tauri dev` reinicia assim), a próxima
  abertura mata o que sobrou e apaga os `.cmd` antigos.
- **Navegador aberto por um script entra no job.** Se o script abrir o navegador (`--open`) com ele fechado, o stop
  fecha o navegador junto. A ideia para resolver é um campo de URL que o próprio app abre, fora do job (ainda não
  feito).
- **Só redimensionar o pty quando o tamanho muda de verdade** (`refit` em `main.js`): todo resize faz o ConPTY
  redesenhar a tela, e as linhas apareciam repetidas.
- **Visão do grupo é por linhas:** a saída de cada processo é quebrada em linhas, perde os comandos de cursor (mantém
  as cores), troca movimento de cursor para a linha de baixo por `\n` (o ConPTY às vezes não manda `\n` e as linhas
  grudavam) e descarta linhas vazias e quadros do spinner do npm.
- **Config é do front:** o Rust só lê e grava `config.json` inteiro (gravação atômica: escreve `.tmp` e renomeia). A
  forma dos dados está em `src/main.js` (`config`).

## Convenções

- Código, nomes e comentários em inglês. **Nenhum texto de interface fixo no código:** todo texto vai em
  `src/i18n.js` (chave e valor), **nos dois idiomas** (`pt` e `en`), e é usado com `t("chave", { var })`. No HTML,
  use `data-i18n`, `data-i18n-title`, `data-i18n-placeholder` ou `data-i18n-html` (este só para marcação nossa).
  O padrão é português; idioma e tema (sistema/claro/escuro) ficam em `config.settings`.
- Cores só por variável CSS (`:root` = escuro, `:root[data-theme="light"]` = claro). O terminal tem a paleta de cada
  tema em `TERM_THEMES` (`main.js`).
- Links externos (como o Doar, `ko-fi.com/brunosajermann`) abrem com `openUrl` do `tauri-plugin-opener`: o navegador
  sai do próprio app, fora da árvore de processos dos scripts.
- Front sem framework: HTML + JS puro (`src/main.js`), DOM montado com o helper `h()`. Não usar `innerHTML` com
  conteúdo vindo de arquivos (nomes de pacote, JSON).
- Só Windows por enquanto (Job Object, `.cmd`, ConPTY). Existe um stub para outros sistemas só para compilar.
- Os commits são feitos pelo usuário: não commitar.
