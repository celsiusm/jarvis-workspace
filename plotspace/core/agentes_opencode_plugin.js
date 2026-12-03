// JARVIS — plugin de PERMISOS para los Agentes que corren con OpenCode.
//
// El par del `--permission-prompt-tool` de Claude: antes de cada herramienta
// (`tool.execute.before`) le pregunta a Jarvis si la persona la permite. Si hay
// que preguntar, Jarvis muestra la tarjeta «Permitir / Denegar» en el chat del
// agente y esta llamada ESPERA la respuesta. Si la deniega, se lanza un error:
// OpenCode no ejecuta la herramienta y el modelo lee el motivo.
//
// Lo carga el runtime de Agentes (core/agentes.py) por OPENCODE_CONFIG_CONTENT
// → plugin: ["file://…/agentes_opencode_plugin.js"], sólo en los turnos de un
// agente; la identidad viene del entorno (JARVIS_URL, JARVIS_AGENTE_ID,
// JARVIS_AGENTE_TOKEN). Fuera de un agente (sin esas variables) no hace nada.
//
// Qué NO consulta: lo que sólo mira (read, glob, grep, list, todo…) y las
// herramientas del propio Jarvis (jarvis_*): esas ya las controla el server.
// La traducción de nombres y la decisión viven en Python (una sola fuente).
// Un ÚNICO export (como scripts/opencode_jarvis_plugin.js): OpenCode trata cada
// export del módulo como un plugin.

const SOLO_MIRA = new Set(["read", "glob", "grep", "list", "ls", "todoread", "todowrite", "task", "skill"]);

function debePreguntar(tool) {
  const t = String(tool || "");
  return !!t && !SOLO_MIRA.has(t) && !t.startsWith("jarvis_");
}

async function pedirPermiso(tool, args, env = process.env, fetchFn = globalThis.fetch) {
  const url = env.JARVIS_URL, id = env.JARVIS_AGENTE_ID, tok = env.JARVIS_AGENTE_TOKEN;
  if (!url || !id || !tok) return { behavior: "allow" };          // fuera de un agente
  const r = await fetchFn(`${url}/api/bots/${id}/mcp/llamar`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-jarvis-agente": tok },
    body: JSON.stringify({ nombre: "permiso", args: { tool_name: tool, input: args || {}, motor: "opencode" } }),
  });
  const d = await r.json();
  const texto = d && d.content && d.content[0] && d.content[0].text;
  try { return JSON.parse(texto || "{}"); } catch { return { behavior: "deny", message: String(texto || "Jarvis no respondió.") }; }
}

export const JarvisAgentePermisos = async () => {
  if (!process.env.JARVIS_AGENTE_ID) return {};
  return {
    "tool.execute.before": async (input, output) => {
      const tool = input && input.tool;
      if (!debePreguntar(tool)) return;
      let decision;
      try {
        decision = await pedirPermiso(tool, output && output.args);
      } catch (e) {
        // Si Jarvis no contesta, NO se ejecuta: mejor frenar que actuar sin permiso.
        throw new Error(`Jarvis no respondió el permiso (${e && e.message ? e.message : e}).`);
      }
      if (!decision || decision.behavior !== "allow") {
        throw new Error(decision && decision.message ? decision.message : "La persona no lo permitió.");
      }
    },
  };
};
