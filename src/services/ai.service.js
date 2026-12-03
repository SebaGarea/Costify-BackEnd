import Anthropic, { APIError, APIConnectionError, APIUserAbortError } from "@anthropic-ai/sdk";

// Proveedor: Claude (API de Anthropic, pago por uso).
// Para cambiar de proveedor basta con reescribir streamChat manteniendo la firma.
const DEFAULT_MODEL = "claude-haiku-5-5";
const MAX_TOOL_ROUNDS = 5;
const MAX_REINTENTOS = 3; // por request, ante errores transitorios (429/529/5xx/red)
const MAX_TOKENS = 8000;
const MAX_ESPERA_MS = 10000;

let sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 429 (rate limit), 529 (sobrecargado), 5xx o fallo de red: vale reintentar.
// Un error en medio del stream (evento SSE "error") llega sin status pero con type.
const TIPOS_TRANSITORIOS = ["rate_limit_error", "overloaded_error", "api_error"];
const esTransitorio = (e) => {
  if (e instanceof APIUserAbortError) return false;
  if (e instanceof APIConnectionError) return true;
  if (!(e instanceof APIError)) return false;
  const s = e.status;
  if (s === 429 || (typeof s === "number" && s >= 500)) return true;
  return TIPOS_TRANSITORIOS.includes(e.type ?? e.error?.error?.type);
};

// Respeta retry-after si viene; si no, backoff exponencial con algo de jitter.
const esperaMs = (err, intento) => {
  const ra = Number(err?.headers?.get?.("retry-after"));
  if (Number.isFinite(ra) && ra > 0) return Math.min(ra * 1000, MAX_ESPERA_MS);
  return Math.min(500 * 2 ** intento + Math.floor(Math.random() * 250), MAX_ESPERA_MS);
};

// ---------- Soporte de effort por modelo ----------
// No todos los modelos aceptan output_config.effort (ej: Haiku 4.5, Sonnet 4.5 y
// anteriores devuelven 400). Se consulta la API de modelos (capabilities.effort)
// una vez por modelo y nivel; si esa consulta falla, se usa esta lista de
// modelos viejos conocidos sin effort.
const SIN_EFFORT = [
  /^claude-3/, // Claude 3.x
  /^claude-(haiku|sonnet)-4-5/, // Haiku 4.5, Sonnet 4.5
  /^claude-(sonnet|opus)-4(-[01])?(-\d{8})?$/, // Sonnet 4, Opus 4, Opus 4.1
];
const effortPorModelo = new Map();

const soportaEffort = async (anthropic, model, nivel) => {
  const clave = `${model}:${nivel}`;
  if (effortPorModelo.has(clave)) return effortPorModelo.get(clave);
  const porLista = !SIN_EFFORT.some((re) => re.test(model));
  let ok = porLista;
  try {
    const info = await anthropic.models.retrieve(model);
    const effort = info?.capabilities?.effort;
    if (effort) ok = Boolean(effort.supported && effort[nivel]?.supported);
  } catch {
    ok = porLista;
  }
  effortPorModelo.set(clave, ok);
  return ok;
};

let client = null;
const getClient = () => {
  if (client) return client;
  if (!process.env.ANTHROPIC_API_KEY) return null;
  // maxRetries: 0 → los reintentos los manejamos acá, para no duplicar texto ya emitido.
  client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 0 });
  return client;
};

// Claude no acepta mensajes vacíos y la conversación debe empezar por el usuario.
const normalizarMensajes = (messages) => {
  const out = messages
    .map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: String(m.content ?? "") }))
    .filter((m) => m.content.trim());
  while (out.length && out[0].role === "assistant") out.shift();
  return out;
};

/**
 * Stream de chat con soporte de tool-calling.
 * @param {Object} opts
 * @param {string} opts.system
 * @param {Array<{role:'user'|'assistant', content:string}>} opts.messages
 * @param {Array} [opts.tools] - herramientas en formato Anthropic (name, description, input_schema)
 *   y, opcionalmente, herramientas de servidor (ej: web_search). Las de servidor las ejecuta Anthropic.
 * @param {(name:string, args:object)=>Promise<any>} [opts.executeTool]
 * @param {(chunk:string)=>void} opts.onChunk
 * @param {(name:string)=>void} [opts.onToolStart] - se llama al ejecutar una herramienta (propia o de servidor)
 * @param {string} [opts.model] - default: AI_MODEL_INTERNO
 * @param {string} [opts.effort] - low | medium | high. Default: AI_EFFORT_INTERNO o "low".
 *   No se envía si el modelo no lo soporta.
 * @returns {Promise<string>}
 */
export const streamChat = async ({
  system,
  messages = [],
  tools,
  executeTool,
  onChunk,
  onToolStart,
  model,
  effort,
}) => {
  const anthropic = getClient();
  if (!anthropic) {
    throw new Error("ANTHROPIC_API_KEY no está configurada en el servidor");
  }

  const historial = normalizarMensajes(messages);
  if (!historial.length) throw new Error("No hay mensajes para enviar al asistente");

  const modelo = model || process.env.AI_MODEL_INTERNO || DEFAULT_MODEL;
  const nivelEffort = effort || process.env.AI_EFFORT_INTERNO || "low";
  // Si el modelo no soporta effort (o ese nivel), no se manda: se usa su comportamiento por defecto.
  const conEffort = await soportaEffort(anthropic, modelo, nivelEffort);

  const baseParams = {
    model: modelo,
    max_tokens: MAX_TOKENS,
    system,
    ...(conEffort ? { output_config: { effort: nivelEffort } } : {}),
    ...(tools?.length ? { tools } : {}),
  };

  let full = "";

  // Un request (una vuelta del loop) con reintentos. Si este request ya emitió
  // texto al cliente, no se reintenta: duplicaría la respuesta. Las vueltas
  // anteriores no se repiten, así que las herramientas no se ejecutan dos veces.
  const pedir = async () => {
    for (let intento = 0; ; intento += 1) {
      let emitio = false;
      try {
        const stream = anthropic.messages.stream({ ...baseParams, messages: historial });
        stream.on("text", (text) => {
          if (!text) return;
          emitio = true;
          full += text;
          onChunk?.(text);
        });
        // Herramientas de servidor (web_search): no pasan por executeTool, las
        // detectamos al empezar el bloque para mostrar el indicador en el front.
        stream.on("streamEvent", (event) => {
          if (event.type === "content_block_start" && event.content_block?.type === "server_tool_use") {
            onToolStart?.(event.content_block.name);
          }
        });
        return await stream.finalMessage();
      } catch (err) {
        if (emitio || intento >= MAX_REINTENTOS || !esTransitorio(err)) throw err;
        await sleep(esperaMs(err, intento));
      }
    }
  };

  for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
    const response = await pedir();

    // El contenido completo (incluye thinking y resultados de herramientas de
    // servidor) vuelve tal cual: la API lo exige para continuar la conversación.
    if (response.stop_reason === "pause_turn") {
      historial.push({ role: "assistant", content: response.content });
      continue;
    }

    if (response.stop_reason === "refusal") {
      if (!full) {
        const aviso = "No puedo ayudarte con esa consulta.";
        full += aviso;
        onChunk?.(aviso);
      }
      break;
    }

    const calls = response.content.filter((b) => b.type === "tool_use");
    if (response.stop_reason !== "tool_use" || !calls.length) break;

    historial.push({ role: "assistant", content: response.content });

    // Todos los resultados van juntos en un único mensaje del usuario.
    const resultados = [];
    for (const call of calls) {
      onToolStart?.(call.name);
      let data;
      let isError = false;
      try {
        data = executeTool ? await executeTool(call.name, call.input || {}) : { error: "Sin ejecutor de herramientas" };
      } catch (err) {
        data = { error: err.message };
        isError = true;
      }
      resultados.push({
        type: "tool_result",
        tool_use_id: call.id,
        content: typeof data === "string" ? data : JSON.stringify(data ?? null),
        ...(isError ? { is_error: true } : {}),
      });
    }
    historial.push({ role: "user", content: resultados });
  }

  return full;
};

// Solo para tests: inyectar un cliente falso y evitar esperas reales.
export const __testing = {
  setClient: (c) => {
    client = c;
  },
  setSleep: (fn) => {
    sleep = fn;
  },
  resetEffortCache: () => effortPorModelo.clear(),
};
