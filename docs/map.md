# Mapa do projeto

## Módulos

| Arquivo | O que faz |
|---|---|
| `src-tauri/src/main.rs` | Entrada do app. Comandos `load_config`, `save_config`, `backup_config`, `export_config`, `read_config_file` (backup das configurações), `read_package` (scripts, gerenciador pelo lockfile, conteúdo bruto), `default_log_dir`, `open_path` (abre um `.log` ou uma pasta pelo Explorer). Ao sair, mata tudo. |
| `src-tauri/src/procs.rs` | Processos: inicia no pseudo-terminal (`start_process`), para (`stop_process`), redimensiona (`resize_all`), lista os que rodam (`list_running`). Emite os eventos `proc-output` e `proc-exit`. |
| `src-tauri/src/log.rs` | Log em disco por play (`LogWriter`): tira códigos de terminal, põe a hora em cada linha, ignora o redesenho após um resize. `cleanup_logs` apaga os antigos (só arquivos com o nome que o app usa). |
| `src-tauri/src/job.rs` | Job Object do Windows: a árvore de processos morre junta. |
| `src-tauri/src/tree.rs` | Árvore de processos por PID (com horário de criação): pega quem escapa do job, como apps da Store. |
| `src-tauri/tauri.conf.json` | Nome, identificador, janela, ícones. |
| `src-tauri/capabilities/default.json` | Permissões do front (`core:default`, `dialog:default`). |
| `src/main.js` | Todo o front: estado, terminal (xterm.js), barra lateral (com busca), cabeçalho, abas, busca no terminal, diálogos (comando, pacote, grupo, configurações), grupos. |
| `src/stamp.js` | Hora de chegada em cada linha do terminal, numa margem à esquerda (ver "Decisões" no CLAUDE.md). |
| `src/i18n.js` | Textos da interface em pt e en (chave e valor), `t()`, idioma atual e `applyStatic()` para o HTML. |
| `src/style.css` | Estilos por variáveis: tema escuro e claro (o JSON usa as cores Dark+ / Light+ do VS Code). Rodapé da barra lateral. |
| `index.html` | Estrutura da página, a barra de busca do terminal e os diálogos de comando, pacote, grupo e configurações. |
| `examples/` | Pacotes de teste (`ticker.cjs` simula servidor, teste e crash). |

## Seções do `src/main.js`

State → DOM helper → Button icons → Terminal → Targets → Output buffers → Run / stop → Events from the backend →
Views → Find in terminal → Tabs (Terminal / package.json) → Sidebar search → Config (pacote, comando, grupo) →
Settings (idioma, tema, rodapé) → Logs on disk → Settings dialog → Boot.

Alvos são identificados como `s:<idDoPacote>:<script>` (script de pacote) e `c:<idDoComando>` (comando livre).

## Pastas de dados

| Onde | O quê |
|---|---|
| `data\config.json` | Versão do formato (`version`), pacotes, comandos, grupos e preferências (`settings`: idioma, tema, histórico em linhas, pasta e dias dos logs). |
| `data\config.*.bak.json` | Cópias do config: antes de converter um formato antigo (`v0`, `v1`...) e antes de importar um backup (`before-import`). |
| `data\window-state.json` | Tamanho, posição e se a janela estava maximizada (plugin `window-state`, gravado ao fechar). |
| `data\logs\` | Logs em disco (pasta padrão; dá para trocar nas configurações): `<nome>\<nome> AAAA-MM-DD HH-MM-SS.log`. |

`data\` fica ao lado do `.exe`; em desenvolvimento, na raiz do projeto (ignorada pelo git). Se não der para gravar
lá, vale `%APPDATA%\com.devscriptrunner.desktop\`, que também é de onde a config antiga é copiada na primeira vez.
O WebView2 continua guardando o cache dele em `%LOCALAPPDATA%\com.devscriptrunner.desktop\` (não é config).
| `%TEMP%\dev-script-runner\` | `.cmd` temporário de cada execução (apagado ao terminar) e `running.json` (processos rastreados, para limpar depois de um travamento). |

## Nomes antigos

- "Scripts Run Dev": nome sugerido antes; o nome final é **Dev Script Runner**.
