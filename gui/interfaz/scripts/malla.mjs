// Convierte ../consola/brazo_mesh.js (generado desde ASSY BRAZO.step) a public/brazo_mesh.json.
// Ejecutar tras regenerar la malla: npm run malla
import { readFileSync, writeFileSync } from "node:fs";
const src = readFileSync(new URL("../../consola/brazo_mesh.js", import.meta.url), "utf8");
const json = src.slice(src.indexOf("{"), src.lastIndexOf("}") + 1);
JSON.parse(json);
writeFileSync(new URL("../public/brazo_mesh.json", import.meta.url), json);
console.log("public/brazo_mesh.json", (json.length / 1024).toFixed(0), "KB");
