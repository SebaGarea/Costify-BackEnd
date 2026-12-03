import { expect } from "chai";
import mongoose from "mongoose";
import { ConversacionModel, MensajeClienteModel } from "../../src/dao/models/ConversacionSchema.js";
import { conversacionesService as svc } from "../../src/services/conversaciones.service.js";
import { crearBotVentas } from "../../src/services/botVentas.service.js";

// Flujo completo del bot (guardar mensaje → decidir) con Mongo LOCAL real y la IA falsa.
// Base propia que se borra. Si no hay Mongo, se saltea. Nunca toma la URI del .env.
const URI = process.env.TEST_MONGO_URI || "mongodb://127.0.0.1:27017";
const DB = "costify_test_flujo_bot_ventas_e2e";

const INFO = {
  infoPublica: { horarioAtencion: "" },
  botActivo: true,
  botActivoPorCanal: { instagram: true, messenger: true, whatsapp: false },
};

describe("Integración (Mongo real) - bot de ventas punta a punta (IA falsa)", function () {
  this.timeout(20000);
  let conectado = false;
  let llamadasIA;
  let bot;

  before(async function () {
    if (mongoose.connection.readyState !== 0) return this.skip();
    try {
      await mongoose.connect(URI, { dbName: DB, serverSelectionTimeoutMS: 1500 });
    } catch {
      return this.skip();
    }
    conectado = true;
    await mongoose.connection.db.dropDatabase();
    await ConversacionModel.syncIndexes();
    await MensajeClienteModel.syncIndexes();
  });

  beforeEach(() => {
    llamadasIA = 0;
    bot = crearBotVentas({
      conversaciones: svc,
      getInfoPublica: async () => INFO,
      responder: async ({ mensajes }) => {
        llamadasIA += 1;
        return { ok: true, texto: `Recibí ${mensajes.length} mensajes`, herramientas: [] };
      },
    });
  });

  after(async () => {
    delete process.env.BOT_LIMITE_MENSAJES_HORA;
    if (!conectado) return;
    await mongoose.connection.db.dropDatabase();
    await mongoose.disconnect();
  });

  const llega = async (clienteId, texto, extra = {}) => {
    const r = await svc.registrarEntrante({ canal: "instagram", clienteId, metaMessageId: `m-${Math.random()}`, texto, ...extra });
    return bot.procesarMensaje(r);
  };

  it("responde con el historial guardado", async () => {
    expect(await llega("c1", "hola")).to.deep.equal({ accion: "responder", texto: "Recibí 1 mensajes" });
    expect(await llega("c1", "¿precio?")).to.deep.equal({ accion: "responder", texto: "Recibí 2 mensajes" });
  });

  it("con estado humano no responde y la IA no se llama", async () => {
    const r = await llega("c2", "quiero hablar con una persona real");
    expect(r.motivo).to.equal("palabra_clave");
    const conv = await ConversacionModel.findOne({ clienteId: "c2" }).lean();
    expect(conv.estado).to.equal("humano");

    expect(await llega("c2", "¿hola?")).to.deep.equal({ accion: "nada", razon: "conversacion_en_humano" });
    expect(llamadasIA).to.equal(0);
  });

  it("al pasar el límite por hora deriva una sola vez y después se calla", async () => {
    process.env.BOT_LIMITE_MENSAJES_HORA = "3";
    const acciones = [];
    for (let i = 0; i < 6; i += 1) acciones.push((await llega("c3", `mensaje ${i}`)).accion);

    expect(acciones).to.deep.equal(["responder", "responder", "responder", "derivar", "nada", "nada"]);
    expect(llamadasIA).to.equal(3);
    const conv = await ConversacionModel.findOne({ clienteId: "c3" }).lean();
    expect(conv).to.include({ estado: "humano", motivoDerivacion: "limite_mensajes" });
    // Los mensajes igual quedan guardados para que la persona los vea.
    expect(await MensajeClienteModel.countDocuments({ conversacionId: conv._id })).to.equal(6);
  });

  it("un canal apagado no responde aunque el bot general esté prendido", async () => {
    const r = await svc.registrarEntrante({ canal: "whatsapp", clienteId: "549110000", metaMessageId: "wa-1", texto: "hola" });
    expect(await bot.procesarMensaje(r)).to.deep.equal({ accion: "nada", razon: "bot_apagado" });
  });
});
