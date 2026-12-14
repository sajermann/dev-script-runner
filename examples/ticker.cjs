// Fake dev server for trying Dev Script Runner: colored output, a progress line,
// and a child process (like vite's esbuild) to check that stop kills the whole tree.
const { spawn } = require("node:child_process");
const name = process.argv[2] || "demo";
const mode = process.argv[3] || "serve";

if (mode === "fail") {
  console.log(`\x1b[33m[${name}]\x1b[0m starting...`);
  setTimeout(() => {
    console.error(`\x1b[31mError: porta 3000 já está em uso\x1b[0m`);
    process.exit(1);
  }, 1500);
} else if (mode === "test") {
  console.log(`\x1b[1m${name} tests\x1b[0m`);
  for (const t of ["soma", "agenda cria evento", "agenda remove evento"]) console.log(`  \x1b[32m✓\x1b[0m ${t}`);
  console.log(`\n\x1b[32m3 passed\x1b[0m`);
} else {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  console.log(`\x1b[36m${name}\x1b[0m ready on \x1b[4mhttp://localhost:${name === "front" ? 5173 : 3000}\x1b[0m  (child pid ${child.pid})`);
  let n = 0;
  setInterval(() => {
    n++;
    console.log(`\x1b[90m${new Date().toLocaleTimeString()}\x1b[0m ${name}: request #${n} \x1b[32m200\x1b[0m çãé`);
  }, 2000);
}
