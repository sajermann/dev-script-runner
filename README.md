# Dev Script Runner

**[English](#english) · [Português](#português)**

---

## English

A desktop app for Windows that runs the dev scripts of all your projects from one window, without opening a
terminal for each one. Think of it as a small "Docker for dev": press play, the process runs in the background,
the window shows whether it is running, and you can stop it or read its output at any time.

### Features

- **Packages:** add as many `package.json` files as you like. Their scripts show up with play and stop
  buttons. The package manager (npm, pnpm, yarn, bun) is picked from the lockfile in the folder. You can give
  each package its own name.
- **Custom commands:** name + folder + command, for anything without a `package.json` (python, dotnet,
  docker...).
- **Groups:** put scripts and commands together (for example, a project's back end + front end). Play starts
  them all, stop stops them all, and the group's output shows every process together, each line with a
  colored prefix.
- **Time on every line:** each line of output shows the time it arrived, in a gray column on the left.
- **Search:**
  - in the sidebar, by name, folder or command, to find things fast when you have many projects (`Ctrl+F`);
  - in the terminal, through everything it keeps, including what has scrolled out of view (`Ctrl+F` with the
    terminal focused; `Enter` / `Shift+Enter` to move between results).
- **Logs on disk (optional):** turn it on per package or command. Each play writes one `.log` file with the
  time on every line and no color codes. Old logs can be deleted automatically after a number of days.
- **Read-only terminal:** nobody types in it. `Ctrl+C` copies (it never kills anything), `Ctrl+A` selects all,
  right-click copies. Stopping is done with the button.
- **Processes that die on their own** (a crash, another tool killed it, the port was taken) turn red with the
  exit code and the time, ready to start again. States: running, stopped by you, finished (code 0), died.
- **Nothing is left behind:** stop kills the whole process tree (cmd → npm → node → children), and closing the
  app, or the app crashing, kills everything it started.
- **Package details:** a `package.json` tab shows what was read, when, and the file formatted as in VS Code.
- **Settings:** how many lines of history each terminal keeps, the logs folder and how long to keep the logs.
- Light and dark themes and English or Portuguese; both follow the system until you pick one.

### Requirements

- Windows 10 or 11 (with WebView2, which comes with Windows 11 and recent Windows 10).
- To build from source: [Node.js](https://nodejs.org/) and [Rust](https://rustup.rs/).

### Running from source

```powershell
npm install
npm run tauri dev
```

### Building the installer

```powershell
npm run tauri build
```

The installer is written to `src-tauri/target/release/bundle/`.

### Building the portable version

```powershell
npm run portable
```

This writes `release/Dev-Script-Runner-<version>-portable-x64.zip`: just unzip it and run
`Dev Script Runner.exe`. The GitHub Actions workflow builds the same zip; pushing a tag `v<version>`
creates a draft release with it.

### Trying it out

`examples/demo-back` and `examples/demo-front` are test packages: `dev` behaves like a server that starts a
child process, `test` finishes with code 0, and `broken` dies with code 1.

### Where data is kept

| Where | What |
|---|---|
| `data\config.json` | Packages, commands, groups and settings. |
| `data\window-state.json` | Window size and position. |
| `data\logs\` | Logs on disk (default folder; it can be changed in the settings). |
| `%TEMP%\dev-script-runner\` | Temporary files of the running commands. |

`data\` is a folder next to `Dev Script Runner.exe`, so the app is fully portable: copy the folder and
everything comes along. In development it is the `data\` folder at the project root. If the app's folder
cannot be written (for example inside `Program Files`), `%APPDATA%\com.devscriptrunner.desktop\` is used
instead.

Only one copy of the app runs at a time: opening it again brings the open window to the front.

### How it works

- **Back end (Rust, Tauri 2):** each command runs in a pseudo-terminal (ConPTY, through `portable-pty`), so
  colors and progress bars come out as in a real terminal. Each process goes into a Windows Job Object, and
  its child processes are also tracked by PID (some apps, like those from the Microsoft Store, start outside
  the job), so stop and quit take the whole tree down. The app learns right away when a process ends, however
  it ends. Logs on disk are written by the back end.
- **Front end:** plain HTML and JavaScript, with [xterm.js](https://xtermjs.org/) for the terminal.

### Support

If the app is useful to you, you can buy me a coffee at [ko-fi.com/brunosajermann](https://ko-fi.com/brunosajermann).

### License

[MIT](LICENSE): you can use, change and share it freely, as long as the copyright notice stays.

---

## Português

Um app para Windows que roda os scripts de desenvolvimento de todos os seus projetos numa janela só, sem
abrir um terminal para cada um. É tipo um "Docker para dev": dá play, o processo roda por baixo, a janela
mostra se está rodando, e dá para parar ou ver a saída a qualquer momento.

### O que ele faz

- **Pacotes:** cadastre quantos `package.json` quiser. Os scripts aparecem com botões de play e stop. O
  gerenciador (npm, pnpm, yarn, bun) é escolhido pelo lockfile da pasta. Dá para dar um nome próprio a cada
  pacote.
- **Comandos livres:** nome + pasta + comando, para o que não tem `package.json` (python, dotnet, docker...).
- **Grupos:** juntam scripts e comandos (por exemplo, o back e o front de um projeto). Play inicia todos,
  stop para todos, e a saída do grupo mostra todos juntos, cada linha com um prefixo colorido.
- **Hora em cada linha:** cada linha da saída mostra a hora em que chegou, numa coluna cinza à esquerda.
- **Busca:**
  - na barra lateral, por nome, pasta ou comando, para achar rápido quando há muitos projetos (`Ctrl+F`);
  - no terminal, em tudo o que ele guarda, inclusive o que já rolou para cima (`Ctrl+F` com o terminal em
    foco; `Enter` / `Shift+Enter` para ir de um resultado a outro).
- **Logs em disco (opcional):** ligado em cada pacote ou comando. Cada play grava um arquivo `.log` com a hora
  em cada linha e sem os códigos de cor. Os logs antigos podem ser apagados sozinhos depois de alguns dias.
- **Terminal só leitura:** ninguém digita nele. `Ctrl+C` copia (nunca mata nada), `Ctrl+A` seleciona tudo,
  botão direito copia. Parar é só pelo botão.
- **Processo que morre por fora** (crash, outra ferramenta matou, porta ocupada) fica vermelho com o código de
  saída e o horário, pronto para dar play de novo. Estados: rodando, parado por você, terminou (código 0),
  morreu.
- **Não sobra nada rodando:** o stop mata a árvore inteira (cmd → npm → node → filhos), e fechar o app, ou o
  app travar, mata tudo o que ele iniciou.
- **Detalhes do pacote:** a aba `package.json` mostra o que foi lido, quando foi lido e o arquivo formatado
  como no VS Code.
- **Configurações:** quantas linhas de histórico cada terminal guarda, a pasta dos logs e por quanto tempo
  guardar os logs.
- Tema claro e escuro e português ou inglês; os dois seguem o sistema até você escolher.

### Requisitos

- Windows 10 ou 11 (com o WebView2, que já vem no Windows 11 e nos Windows 10 mais novos).
- Para compilar: [Node.js](https://nodejs.org/) e [Rust](https://rustup.rs/).

### Rodar a partir do código

```powershell
npm install
npm run tauri dev
```

### Gerar o instalador

```powershell
npm run tauri build
```

O instalador fica em `src-tauri/target/release/bundle/`.

### Gerar a versão portátil

```powershell
npm run portable
```

Gera `release/Dev-Script-Runner-<versão>-portable-x64.zip`: é só descompactar e abrir o
`Dev Script Runner.exe`. O workflow do GitHub Actions gera o mesmo zip; mandar uma tag `v<versão>` cria
uma release em rascunho com ele.

### Para testar

`examples/demo-back` e `examples/demo-front` são pacotes de teste: `dev` simula um servidor que inicia um
processo filho, `test` termina com código 0 e `broken` morre com código 1.

### Onde ficam os dados

| Onde | O quê |
|---|---|
| `data\config.json` | Pacotes, comandos, grupos e configurações. |
| `data\window-state.json` | Tamanho e posição da janela. |
| `data\logs\` | Logs em disco (pasta padrão; dá para trocar nas configurações). |
| `%TEMP%\dev-script-runner\` | Arquivos temporários dos comandos em execução. |

`data\` é uma pasta ao lado do `Dev Script Runner.exe`, então o app é totalmente portátil: copiou a pasta,
levou tudo junto. Em desenvolvimento é a pasta `data\` na raiz do projeto. Se a pasta do app não puder ser
gravada (por exemplo dentro de `Arquivos de Programas`), é usada a `%APPDATA%\com.devscriptrunner.desktop\`.

Só uma cópia do app roda por vez: abrir de novo traz a janela que já está aberta para a frente.

### Como funciona

- **Backend (Rust, Tauri 2):** cada comando roda num pseudo-terminal (ConPTY, via `portable-pty`), então cores
  e barras de progresso saem como num terminal normal. Cada processo entra num Job Object do Windows, e os
  processos filhos também são rastreados por PID (alguns apps, como os da Microsoft Store, nascem fora do job),
  então o stop e o fechamento do app derrubam a árvore toda. O app fica sabendo na hora quando um processo
  termina, seja como for. Os logs em disco são gravados pelo backend.
- **Front:** HTML e JavaScript puro, com o [xterm.js](https://xtermjs.org/) para o terminal.

### Apoie

Se o app for útil para você, dá para me pagar um café em [ko-fi.com/brunosajermann](https://ko-fi.com/brunosajermann).

### Licença

[MIT](LICENSE): pode usar, modificar e compartilhar à vontade, desde que o aviso de direitos autorais continue junto.
