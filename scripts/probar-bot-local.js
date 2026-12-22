// Prueba el bot de ventas de Instagram en tu PC, sin Meta: simula que un cliente te escribe
// y muestra qué le respondería el bot. No manda nada a Instagram ni avisos.
// Para la prueba el bot se considera PRENDIDO aunque en Configuración esté apagado
// (en la base no se cambia nada de la configuración). Sí guarda la conversación de prueba.
//
// NO lee el .env a propósito y se niega a usar Atlas: solo una base local o de prueba.
// Necesita ANTHROPIC_API_KEY para que responda la IA (sin clave, el bot deriva a una persona).
//
// Con docker-compose.local.yml levantado y el seed corrido:
//   docker compose -f docker-compose.local.yml run --rm -e ANTHROPIC_API_KEY=tu-clave api \
//     node scripts/probar-bot-local.js "¿Cuánto sale la mesa ratona?"
// Para seguir la misma charla, repetí con otro mensaje y el mismo --cliente=nombre.
import mongoose from "mongoose";
import { crearCanalInstagram } from "../src/services/canalInstagram.service.js";
import { crearBotVentas } from "../src/services/botVentas.service.js";
import { conversacionesService } from "../src/services/conversaciones.service.js";
import { configuracionService } from "../src/services/configuracion.service.js";

const args = process.argv.slice(2);
const cliente = (args.find((a) => a.startsWith("--cliente=")) || "--cliente=local").split("=")[1];
const texto = args.filter((a) => !a.startsWith("--")).join(" ").trim();
const uri = process.env.MONGO_URL || "mongodb://127.0.0.1:27017";
const dbName = process.env.DB_NAME || "costify_demo";

if (!texto) {
  console.log('Uso: node scripts/probar-bot-local.js "mensaje del cliente" [--cliente=nombre]');
  process.exit(1);
}
if (/mongodb\.net|mongodb\+srv/i.test(uri)) {
  console.log("✗ Esta prueba no corre contra Atlas (producción). Usá la base local de docker-compose.local.yml.");
  process.exit(1);
}

process.env.INSTAGRAM_MODO_PRUEBA = "true";
process.env.AVISO_DERIVACION_CANAL = "off";

await mongoose.connect(uri, { dbName, serverSelectionTimeoutMS: 5000 });

const bot = crearBotVentas({
  getInfoPublica: async () => ({
    ...(await configuracionService.getInfoPublica()),
    botActivo: true,
    botActivoPorCanal: { instagram: true, messenger: false, whatsapp: false },
  }),
});
const canal = crearCanalInstagram({ bot, esperaEcoMs: 0 });

const r = await canal.procesarEvento(
  {
    tipo: "entrante",
    clienteId: `prueba-${cliente}`,
    nombre: `Prueba ${cliente}`,
    metaMessageId: `prueba-in-${Date.now()}`,
    texto,
    tipoMensaje: "texto",
    fecha: new Date(),
  },
  { forzarPrueba: true }
);

if (r.error) {
  console.log(`✗ Error: ${r.error}`);
} else {
  console.log(`\nCliente: ${texto}`);
  const d = r.decision;
  if (d.accion === "nada") console.log(`Bot: (no responde: ${d.razon})`);
  else console.log(`Bot${d.accion === "derivar" ? ` [deriva: ${d.motivo}]` : ""}: ${d.texto}`);
  if (d.accion === "derivar") {
    console.log("\nLa conversación quedó en manos de una persona. Para seguir probando con el bot, usá otro --cliente.");
  }
}
await mongoose.disconnect();
