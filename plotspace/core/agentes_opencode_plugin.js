// JARVIS — PERMISSION plugin for the Agents that run on OpenCode.
//
// The pair of Claude's `--permission-prompt-tool`: before each tool (`tool.execute.before`) it asks Jarvis
// whether the person allows it. If it has to ask, Jarvis does it in the agent's chat and this call WAITS for
// the answer. On a «no» it throws: OpenCode doesn't run the tool and the model reads the reason.
//
// The Agents' runtime loads it (OPENCODE_CONFIG_CONTENT → plugin: ["file://…"]) only in an agent's turns; who
// it is comes from the environment. Without those variables it does nothing.
//
// It doesn't ask about what only looks (read, glob, grep, list, todo…) nor Jarvis' own tools (jarvis_*): the
// server already controls those. Names are translated and decided in Python, in one place.
// ONE export only: OpenCode takes each export of the module for a plugin.

const SOLO_MIRA = new Set(["read", "glob", "grep", "list", "ls", "todoread", "todowrite", "task", "skill"]);

function debePreguntar(tool) {
  const t = String(tool || "");
  return !!t && !SOLO_MIRA.has(t) && !t.startsWith("jarvis_");
}

async function pedirPermiso(tool, args, env = process.env, fetchFn = globalThis.fetch) {
  const url = env.JARVIS_URL, id = env.JARVIS_AGENTE_ID, tok = env.JARVIS_AGENTE_TOKEN;
  if (!url || !id || !tok) return { behavior: "allow" };          // not in an agent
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
        // If Jarvis does not answer, it does NOT run: better to stop than to act without permission.
        throw new Error(`Jarvis no respondió el permiso (${e && e.message ? e.message : e}).`);
      }
      if (!decision || decision.behavior !== "allow") {
        throw new Error(decision && decision.message ? decision.message : "La persona no lo permitió.");
      }
    },
  };
};
