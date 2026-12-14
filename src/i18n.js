// Interface texts. Keys are the same in every language; {name} marks a value filled in by t().
// Texts with markup (empty screen hint) are ours, never from files, so they may go in as HTML.

const strings = {
  pt: {
    "lang.name": "Português",
    "lang.switchTo": "Mudar para English",
    "theme.system": "Tema: igual ao sistema",
    "theme.light": "Tema: claro",
    "theme.dark": "Tema: escuro",
    "footer.by": "Por Bruno Sajermann",
    "footer.version": "Versão {v}",
    "footer.donate": "Doar",

    "side.groups": "Grupos",
    "side.packages": "Pacotes",
    "side.commands": "Comandos",
    "side.addGroup": "Novo grupo",
    "side.addPackage": "Adicionar package.json",
    "side.addCommand": "Novo comando livre",
    "side.noGroups": "Nenhum grupo ainda",
    "side.noPackages": "Clique em + e escolha um package.json",
    "side.noCommands": "Qualquer comando: python, dotnet, docker...",
    "side.error": "erro",
    "side.runningCount": "{n} rodando",
    "side.reread": "Reler package.json",
    "side.removePackage": "Remover pacote",
    "side.removeGroup": "Remover grupo",
    "side.removeCommand": "Remover comando",
    "side.edit": "Editar",
    "side.start": "Iniciar",
    "side.stop": "Parar",
    "side.startAll": "Iniciar todos",
    "side.stopAll": "Parar todos",

    "empty.add": "Adicione um <b>package.json</b> ou um <b>comando</b> na barra lateral e clique num script para ver a saída dele aqui.",
    "empty.hint": "O terminal é só leitura: <kbd>Ctrl+C</kbd> copia o texto selecionado, <kbd>Ctrl+A</kbd> seleciona tudo, botão direito copia.",

    "view.none": "Nada selecionado",
    "view.package": "pacote",
    "view.removed": "(removido)",
    "view.openOnly": "Abrir só este",
    "view.groupRunning": "{running}/{total} rodando",

    "status.idle": "Parado",
    "status.running": "Rodando desde {time}",
    "status.stopped": "Parado por você às {time}",
    "status.exited": "Terminou às {time} (código 0)",
    "status.crashed": "Morreu às {time}",
    "status.code": " (código {code})",

    "btn.start": "▶ Iniciar",
    "btn.stop": "■ Parar",
    "btn.restart": "↻ Reiniciar",
    "btn.startAll": "▶ Iniciar todos",
    "btn.startStopped": "▶ Iniciar parados",
    "btn.stopAll": "■ Parar todos",
    "btn.clear": "Limpar",
    "btn.clearTitle": "Limpar a saída",
    "btn.copyAll": "Copiar tudo",
    "btn.copyAllTitle": "Copiar toda a saída",
    "btn.cancel": "Cancelar",
    "btn.save": "Salvar",
    "btn.pick": "Escolher…",
    "btn.edit": "✎ Editar",

    "note.cannotStart": "não dá para iniciar: script ou pacote não encontrado",
    "note.startFailed": "falhou ao iniciar: {err}",
    "note.stopped": "parado por você às {time}",
    "note.exited": "terminou às {time} (código 0)",
    "note.crashed": "o processo morreu às {time} (código {code})",

    "tab.terminal": "Terminal",
    "tab.command": "Comando",

    "info.file": "Arquivo",
    "info.path": "Caminho",
    "info.readAt": "Lido às",
    "info.manager": "Gerenciador",
    "info.managerBy": "{m} (pelo lockfile da pasta)",
    "info.reread": "↻ Reler agora",
    "info.rereadOk": "✓ relido agora",
    "info.readError": "Erro ao ler",
    "info.thisScript": "Este script",
    "info.name": "Nome",
    "info.inPackage": "No package.json",
    "info.notInFile": "(não existe mais no arquivo)",
    "info.runs": "O app executa",
    "info.inFolder": "Na pasta",
    "info.scriptsFound": "Scripts encontrados ({n})",
    "info.openScript": "Abrir este script",
    "info.content": "Conteúdo do arquivo",
    "info.command": "Comando",
    "info.folder": "Pasta",
    "info.cmdFile": "O app executa (arquivo .cmd temporário)",

    "dlg.newCommand": "Novo comando",
    "dlg.editCommand": "Editar comando",
    "dlg.newGroup": "Novo grupo",
    "dlg.editGroup": "Editar grupo",
    "dlg.name": "Nome",
    "dlg.folder": "Pasta",
    "dlg.command": "Comando",
    "dlg.groupMembers": "O que roda junto",
    "dlg.commandsHead": "Comandos",
    "dlg.addFirst": "Adicione pacotes ou comandos primeiro.",
    "dlg.pickPackages": "Escolha um ou mais package.json",
    "dlg.pickFolder": "Pasta onde o comando roda",
    "dlg.phName": "backend python",
    "dlg.phGroup": "agenda",

    "ask.removePackage": "Remover \"{name}\" da lista? (o arquivo não é apagado)",
    "ask.removePackageTitle": "Remover pacote",
    "ask.removeCommand": "Remover o comando \"{name}\"?",
    "ask.removeCommandTitle": "Remover comando",
    "ask.removeGroup": "Remover o grupo \"{name}\"? Os processos dele continuam como estão.",
    "ask.removeGroupTitle": "Remover grupo",
  },

  en: {
    "lang.name": "English",
    "lang.switchTo": "Mudar para Português",
    "theme.system": "Theme: same as system",
    "theme.light": "Theme: light",
    "theme.dark": "Theme: dark",
    "footer.by": "By Bruno Sajermann",
    "footer.version": "Version {v}",
    "footer.donate": "Donate",

    "side.groups": "Groups",
    "side.packages": "Packages",
    "side.commands": "Commands",
    "side.addGroup": "New group",
    "side.addPackage": "Add package.json",
    "side.addCommand": "New custom command",
    "side.noGroups": "No groups yet",
    "side.noPackages": "Click + and pick a package.json",
    "side.noCommands": "Any command: python, dotnet, docker...",
    "side.error": "error",
    "side.runningCount": "{n} running",
    "side.reread": "Reload package.json",
    "side.removePackage": "Remove package",
    "side.removeGroup": "Remove group",
    "side.removeCommand": "Remove command",
    "side.edit": "Edit",
    "side.start": "Start",
    "side.stop": "Stop",
    "side.startAll": "Start all",
    "side.stopAll": "Stop all",

    "empty.add": "Add a <b>package.json</b> or a <b>command</b> in the sidebar and click a script to see its output here.",
    "empty.hint": "The terminal is read-only: <kbd>Ctrl+C</kbd> copies the selected text, <kbd>Ctrl+A</kbd> selects all, right-click copies.",

    "view.none": "Nothing selected",
    "view.package": "package",
    "view.removed": "(removed)",
    "view.openOnly": "Open only this one",
    "view.groupRunning": "{running}/{total} running",

    "status.idle": "Stopped",
    "status.running": "Running since {time}",
    "status.stopped": "Stopped by you at {time}",
    "status.exited": "Finished at {time} (code 0)",
    "status.crashed": "Died at {time}",
    "status.code": " (code {code})",

    "btn.start": "▶ Start",
    "btn.stop": "■ Stop",
    "btn.restart": "↻ Restart",
    "btn.startAll": "▶ Start all",
    "btn.startStopped": "▶ Start stopped",
    "btn.stopAll": "■ Stop all",
    "btn.clear": "Clear",
    "btn.clearTitle": "Clear the output",
    "btn.copyAll": "Copy all",
    "btn.copyAllTitle": "Copy the whole output",
    "btn.cancel": "Cancel",
    "btn.save": "Save",
    "btn.pick": "Browse…",
    "btn.edit": "✎ Edit",

    "note.cannotStart": "cannot start: script or package not found",
    "note.startFailed": "failed to start: {err}",
    "note.stopped": "stopped by you at {time}",
    "note.exited": "finished at {time} (code 0)",
    "note.crashed": "the process died at {time} (code {code})",

    "tab.terminal": "Terminal",
    "tab.command": "Command",

    "info.file": "File",
    "info.path": "Path",
    "info.readAt": "Read at",
    "info.manager": "Package manager",
    "info.managerBy": "{m} (from the folder's lockfile)",
    "info.reread": "↻ Reload now",
    "info.rereadOk": "✓ reloaded",
    "info.readError": "Could not read",
    "info.thisScript": "This script",
    "info.name": "Name",
    "info.inPackage": "In package.json",
    "info.notInFile": "(no longer in the file)",
    "info.runs": "The app runs",
    "info.inFolder": "In folder",
    "info.scriptsFound": "Scripts found ({n})",
    "info.openScript": "Open this script",
    "info.content": "File content",
    "info.command": "Command",
    "info.folder": "Folder",
    "info.cmdFile": "The app runs (temporary .cmd file)",

    "dlg.newCommand": "New command",
    "dlg.editCommand": "Edit command",
    "dlg.newGroup": "New group",
    "dlg.editGroup": "Edit group",
    "dlg.name": "Name",
    "dlg.folder": "Folder",
    "dlg.command": "Command",
    "dlg.groupMembers": "What runs together",
    "dlg.commandsHead": "Commands",
    "dlg.addFirst": "Add packages or commands first.",
    "dlg.pickPackages": "Pick one or more package.json",
    "dlg.pickFolder": "Folder the command runs in",
    "dlg.phName": "python backend",
    "dlg.phGroup": "calendar",

    "ask.removePackage": "Remove \"{name}\" from the list? (the file is not deleted)",
    "ask.removePackageTitle": "Remove package",
    "ask.removeCommand": "Remove the command \"{name}\"?",
    "ask.removeCommandTitle": "Remove command",
    "ask.removeGroup": "Remove the group \"{name}\"? Its processes stay as they are.",
    "ask.removeGroupTitle": "Remove group",
  },
};

export const LANGS = Object.keys(strings);

// Portuguese until the user picks another language (saved in config.json).
let lang = "pt";

export const getLang = () => lang;

export function setLang(next) {
  if (strings[next]) lang = next;
  document.documentElement.lang = lang === "pt" ? "pt-BR" : "en";
}

/** Locale for dates and times. */
export const locale = () => (lang === "pt" ? "pt-BR" : "en-US");

export function t(key, vars = {}) {
  const text = strings[lang][key] ?? strings.pt[key] ?? key;
  return text.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? `{${k}}`));
}

/**
 * Fills the static page: data-i18n (text), data-i18n-html (our own markup),
 * data-i18n-title and data-i18n-placeholder.
 */
export function applyStatic(root = document) {
  for (const el of root.querySelectorAll("[data-i18n]")) el.textContent = t(el.dataset.i18n);
  for (const el of root.querySelectorAll("[data-i18n-html]")) el.innerHTML = t(el.dataset.i18nHtml);
  for (const el of root.querySelectorAll("[data-i18n-title]")) el.title = t(el.dataset.i18nTitle);
  for (const el of root.querySelectorAll("[data-i18n-placeholder]")) el.placeholder = t(el.dataset.i18nPlaceholder);
}
