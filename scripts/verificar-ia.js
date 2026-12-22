// Verifica que el asistente de IA (y el bot) puedan hablar con Claude en este servidor.
// No muestra la clave: solo dice si está y si Anthropic la acepta, con una consulta mínima
// (unos pocos tokens de Claude Haiku, menos de un centavo de dólar).
//
// Uso en la VM, parado en deploy/:
//   docker compose -f docker-compose.prod.yml exec api node scripts/verificar-ia.js
import "dotenv/config";
import { streamChat } from "../src/services/ai.service.js";

const modelo = process.env.AI_MODEL_INTERNO || "claude-haiku-5-5";

if (!process.env.ANTHROPIC_API_KEY) {
  console.log("✗ Falta ANTHROPIC_API_KEY en el .env de este servidor. El asistente de IA no puede andar.");
  console.log("  Creala en platform.claude.com (API keys), cargala en deploy/.env.production y reiniciá el contenedor api.");
  process.exit(1);
}
console.log(`• ANTHROPIC_API_KEY cargada. Probando el modelo ${modelo}…`);

try {
  const texto = await streamChat({
    system: "Respondé solo con la palabra OK.",
    messages: [{ role: "user", content: "Probando" }],
    model: modelo,
  });
  console.log(`✓ Claude respondió: "${String(texto).trim().slice(0, 40)}". El asistente de IA puede andar.`);
  process.exit(0);
} catch (err) {
  const status = err?.status ? ` (HTTP ${err.status})` : "";
  console.log(`✗ Anthropic rechazó la consulta${status}: ${err.message}`);
  if (err?.status === 401) console.log("  La clave es inválida o fue revocada: creá una nueva.");
  if (err?.status === 400 && /credit|balance/i.test(err.message)) console.log("  No hay créditos: cargá saldo en platform.claude.com (Billing).");
  if (err?.status === 404) console.log("  El modelo no existe para esta cuenta: revisá AI_MODEL_INTERNO.");
  process.exit(1);
}
