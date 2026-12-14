# Mapa do projeto

## Módulos

| Arquivo | O que faz |
|---|---|
| `src-tauri/src/main.rs` | Entrada do app. Comandos `load_config`, `save_config`, `read_package` (scripts, gerenciador pelo lockfile, conteúdo bruto). Ao sair, mata tudo. |
| `src-tauri/src/procs.rs` | Processos: inicia no pseudo-terminal (`start_process`), para (`stop_process`), redimensiona (`resize_all`), lista os que rodam (`list_running`). Emite os eventos `proc-output` e `proc-exit`. |
| `src-tauri/src/job.rs` | Job Object do Windows: a árvore de processos morre junta. |
| `src-tauri/src/tree.rs` | Árvore de processos por PID (com horário de criação): pega quem escapa do job, como apps da Store. |
| `src-tauri/tauri.conf.json` | Nome, identificador, janela, ícones. |
| `src-tauri/capabilities/default.json` | Permissões do front (`core:default`, `dialog:default`). |
| `src/main.js` | Todo o front: estado, terminal (xterm.js), barra lateral, cabeçalho, abas, diálogos, grupos. |
| `src/i18n.js` | Textos da interface em pt e en (chave e valor), `t()`, idioma atual e `applyStatic()` para o HTML. |
| `src/style.css` | Estilos por variáveis: tema escuro e claro (o JSON usa as cores Dark+ / Light+ do VS Code). Rodapé da barra lateral. |
| `index.html` | Estrutura da página e os diálogos de comando e de grupo. |
| `examples/` | Pacotes de teste (`ticker.cjs` simula servidor, teste e crash). |

## Seções do `src/main.js`

State → DOM helper → Terminal → Targets → Output buffers → Run / stop → Events from the backend → Views →
Tabs (Terminal / package.json) → Config → Settings (idioma, tema, rodapé) → Boot.

Alvos são identificados como `s:<idDoPacote>:<script>` (script de pacote) e `c:<idDoComando>` (comando livre).

## Pastas de dados

| Onde | O quê |
|---|---|
| `%APPDATA%\com.devscriptrunner.desktop\config.json` | Pacotes, comandos, grupos e preferências (`settings`: idioma e tema). |
| `%TEMP%\dev-script-runner\` | `.cmd` temporário de cada execução (apagado ao terminar) e `running.json` (processos rastreados, para limpar depois de um travamento). |

## Nomes antigos

- "Scripts Run Dev": nome sugerido antes; o nome final é **Dev Script Runner**.
