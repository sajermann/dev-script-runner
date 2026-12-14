# Dev Script Runner

Um painel para rodar os scripts de desenvolvimento de vários projetos sem ficar caçando terminal.

- Cadastre quantos `package.json` quiser: os scripts aparecem com um botão de play.
- Cadastre **comandos livres** (python, dotnet, docker...) com a pasta onde rodam.
- Junte tudo em **grupos** (ex.: back + front da agenda): play inicia todos, stop mata todos,
  e a saída do grupo mostra todos juntos, cada um com o seu prefixo colorido.
- O terminal é **só leitura**: `Ctrl+C` copia, `Ctrl+A` seleciona tudo, botão direito copia.
- Se um processo morre por fora (crash, outra ferramenta matou, porta ocupada), ele fica
  vermelho com o código de saída e o horário, e é só dar play de novo.
- Parar mata a árvore inteira (cmd → npm → node → filhos), e fechar o app também mata tudo
  que ele iniciou.

## Rodar

```powershell
npm install
npm run tauri dev
```

Para gerar o instalador:

```powershell
npm run tauri build
```

O instalador fica em `src-tauri/target/release/bundle/`.

A configuração fica em `%APPDATA%\com.devscriptrunner.desktop\config.json`.

## Exemplos

`examples/demo-back` e `examples/demo-front` são pacotes de teste: `dev` simula um servidor,
`test` termina com sucesso e `broken` morre com erro.

## Como funciona

- **Backend (Rust, `src-tauri/src`)**: cada comando roda num pseudo-terminal (ConPTY, via
  `portable-pty`), então cores e barras de progresso saem como num terminal normal. Cada
  processo entra num *Job Object* do Windows, o que faz o stop e o fechamento do app levarem
  todos os filhos junto. Quando o processo termina, de qualquer jeito, o app é avisado na hora.
- **Front (`src/main.js`)**: HTML + JS puro com xterm.js para o terminal.
