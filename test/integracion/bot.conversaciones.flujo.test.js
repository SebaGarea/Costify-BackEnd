import { expect } from "chai";
import mongoose from "mongoose";
import { ConversacionModel, MensajeClienteModel } from "../../src/dao/models/ConversacionSchema.js";
import { conversacionesService as svc } from "../../src/services/conversaciones.service.js";
import { crearHerramientasPublicas } from "../../src/services/herramientasPublicas.service.js";

// Conversaciones del bot contra un Mongo LOCAL real (índices únicos e idempotencia).
// Base propia que se borra. Si no hay Mongo, se saltea. Nunca toma la URI del .env.
const URI = process.env.TEST_MONGO_URI || "mongodb://127.0.0.1:27017";
const DB = "costify_test_flujo_bot_conversaciones";
const HORA = 60 * 60 * 1000;

describe("Integración (Mongo real) - conversaciones del bot", function () {
  this.timeout(15000);
  let conectado = false;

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

  after(async () => {
    if (!conectado) return;
    await mongoose.connection.db.dropDatabase();
    await mongoose.disconnect();
  });

  const entrante = (extra = {}) => ({
    canal: "instagram",
    clienteId: "ig-1",
    nombre: "Ana",
    metaMessageId: `mid-${Math.random()}`,
    texto: "Hola, ¿precio de la mesa?",
    ...extra,
  });

  it("crea la conversación con el primer mensaje y abre la ventana de 24 h", async () => {
    const fecha = new Date();
    const r = await svc.registrarEntrante(entrante({ metaMessageId: "mid-1", fecha }));

    expect(r.duplicado).to.equal(false);
    expect(r.conversacion).to.include({ canal: "instagram", clienteId: "ig-1", nombre: "Ana", estado: "bot" });
    expect(r.conversacion.ventana24hHasta.getTime()).to.equal(fecha.getTime() + 24 * HORA);
    expect(r.mensaje).to.include({ rol: "cliente", texto: "Hola, ¿precio de la mesa?" });
  });

  it("es idempotente: el mismo webhook dos veces no duplica el mensaje", async () => {
    const r = await svc.registrarEntrante(entrante({ metaMessageId: "mid-1" }));
    expect(r).to.deep.equal({ duplicado: true });
    expect(await MensajeClienteModel.countDocuments({ metaMessageId: "mid-1" })).to.equal(1);
  });

  it("dos webhooks iguales en paralelo: uno solo se guarda y hay una sola conversación", async () => {
    const [a, b] = await Promise.all([
      svc.registrarEntrante(entrante({ clienteId: "ig-2", metaMessageId: "mid-par" })),
      svc.registrarEntrante(entrante({ clienteId: "ig-2", metaMessageId: "mid-par" })),
    ]);
    expect([a.duplicado, b.duplicado].sort()).to.deep.equal([false, true]);
    expect(await ConversacionModel.countDocuments({ clienteId: "ig-2" })).to.equal(1);
    expect(await MensajeClienteModel.countDocuments({ metaMessageId: "mid-par" })).to.equal(1);
  });

  it("el mismo cliente en otro canal es otra conversación", async () => {
    const r = await svc.registrarEntrante(entrante({ canal: "messenger" }));
    expect(r.conversacion.canal).to.equal("messenger");
    expect(await ConversacionModel.countDocuments({ clienteId: "ig-1" })).to.equal(2);
  });

  it("historial para la IA: cronológico, con las respuestas del bot, y solo los últimos N", async () => {
    const { conversacion } = await svc.registrarEntrante(entrante({ clienteId: "ig-3", texto: "m0" }));
    await svc.registrarRespuestaBot(conversacion._id, { texto: "r0" });
    for (let i = 1; i <= 3; i += 1) {
      await svc.registrarEntrante(entrante({ clienteId: "ig-3", texto: `m${i}`, fecha: new Date(Date.now() + i * 1000) }));
    }

    expect(await svc.historialParaIA(conversacion._id)).to.deep.equal([
      { role: "user", content: "m0" },
      { role: "assistant", content: "r0" },
      { role: "user", content: "m1" },
      { role: "user", content: "m2" },
      { role: "user", content: "m3" },
    ]);
    expect((await svc.historialParaIA(conversacion._id, { limite: 2 })).map((m) => m.content)).to.deep.equal(["m2", "m3"]);
  });

  it("historial para la IA: toda la charla del día (hora argentina), sin días anteriores", async () => {
    const enviar = (texto, fecha) => svc.registrarEntrante(entrante({ clienteId: "ig-dia", texto, fecha: new Date(fecha) }));
    await enviar("ayer", "2026-03-10T23:59:00-03:00");
    const { conversacion } = await enviar("hoy 0", "2026-03-11T00:00:00-03:00");
    for (let i = 1; i <= 25; i += 1) await enviar(`hoy ${i}`, `2026-03-11T10:${String(i).padStart(2, "0")}:00-03:00`);

    // 23:30 en Argentina ya es el día siguiente en UTC: sigue siendo el mismo día.
    const h = await svc.historialParaIA(conversacion._id, { fecha: new Date("2026-03-11T23:30:00-03:00") });
    expect(h.map((m) => m.content)).to.deep.equal(Array.from({ length: 26 }, (_, i) => `hoy ${i}`));
  });

  it("derivarAHumano de las herramientas pasa la conversación a humano con motivo y resumen", async () => {
    const { conversacion } = await svc.registrarEntrante(entrante({ clienteId: "ig-4" }));
    const h = crearHerramientasPublicas({ onDerivar: (d) => svc.derivar(conversacion._id, d) });

    await h.executeTool("derivarAHumano", { motivo: "a_medida", resumen: "Mesa 2x1 para quincho" });

    const c = await svc.getById(conversacion._id);
    expect(c).to.include({ estado: "humano", motivoDerivacion: "a_medida", resumen: "Mesa 2x1 para quincho" });
    expect(c.derivadaEn).to.be.instanceOf(Date);

    const devuelta = await svc.devolverAlBot(conversacion._id);
    expect(devuelta).to.include({ estado: "bot", motivoDerivacion: null, resumen: "" });
  });

  it("una respuesta desde la app (eco) se guarda como humano y pausa el bot, también idempotente", async () => {
    await svc.registrarEntrante(entrante({ clienteId: "ig-5" }));
    const eco = { canal: "instagram", clienteId: "ig-5", metaMessageId: "mid-eco", texto: "Hola Ana, soy Sebi" };

    const r = await svc.registrarRespuestaHumana(eco);
    expect(r.conversacion).to.include({ estado: "humano", motivoDerivacion: "respuesta_humana" });
    expect(r.conversacion.ultimaRespuestaHumana).to.be.instanceOf(Date);
    expect(r.mensaje.rol).to.equal("humano");

    expect(await svc.registrarRespuestaHumana(eco)).to.deep.equal({ duplicado: true });
  });

  it("una derivada vuelve sola al bot cuando escribe el cliente después de 24 h sin actividad humana", async () => {
    const { conversacion } = await svc.registrarEntrante(entrante({ clienteId: "ig-6" }));
    await ConversacionModel.updateOne(
      { _id: conversacion._id },
      { $set: { estado: "humano", motivoDerivacion: "compra", derivadaEn: new Date(Date.now() - 25 * HORA) } }
    );

    const r = await svc.registrarEntrante(entrante({ clienteId: "ig-6", texto: "¿Siguen ahí?" }));
    expect(r.conversacion).to.include({ estado: "bot", motivoDerivacion: null });

    // Con actividad humana reciente se queda en humano.
    await svc.derivar(conversacion._id, { motivo: "compra", resumen: "quiere señar" });
    const r2 = await svc.registrarEntrante(entrante({ clienteId: "ig-6", texto: "¿Y?" }));
    expect(r2.conversacion.estado).to.equal("humano");
  });

  it("el barrido devuelve al bot solo las de más de 24 h sin que nadie responda a mano", async () => {
    const crear = async (clienteId, set) => {
      const { conversacion } = await svc.registrarEntrante(entrante({ clienteId }));
      await ConversacionModel.updateOne({ _id: conversacion._id }, { $set: { estado: "humano", motivoDerivacion: "compra", resumen: "x", ...set } });
      return conversacion._id;
    };
    const vieja = await crear("ig-b1", { derivadaEn: new Date(Date.now() - 30 * HORA) });
    const reciente = await crear("ig-b2", { derivadaEn: new Date(Date.now() - 5 * HORA) });
    const atendida = await crear("ig-b3", {
      derivadaEn: new Date(Date.now() - 40 * HORA),
      ultimaRespuestaHumana: new Date(Date.now() - 2 * HORA),
    });

    const r = await svc.devolverVencidasAlBot();
    expect(r.devueltas).to.be.greaterThanOrEqual(1);

    expect(await svc.getById(vieja)).to.include({ estado: "bot", motivoDerivacion: null, resumen: "" });
    expect((await svc.getById(vieja)).derivadaEn).to.equal(null);
    expect((await svc.getById(reciente)).estado).to.equal("humano");
    expect((await svc.getById(atendida)).estado).to.equal("humano");

    // Segunda pasada: ya no queda nada vencido entre las creadas acá.
    expect((await svc.devolverVencidasAlBot()).devueltas).to.equal(0);
  });

  it("actualizarPerfil guarda nombre y usuario en la conversación y no los pisa con vacío", async () => {
    const { conversacion } = await svc.registrarEntrante(entrante({ clienteId: "ig-perfil", nombre: undefined, metaMessageId: "perfil-1" }));
    expect(conversacion.nombre).to.equal("");
    expect(conversacion.usuario).to.equal("");

    await svc.actualizarPerfil(conversacion._id, { nombre: "Laura Pérez", usuario: "@laura.p" });
    let c = await svc.getById(conversacion._id);
    expect(c).to.include({ nombre: "Laura Pérez", usuario: "laura.p" });

    await svc.actualizarPerfil(conversacion._id, { nombre: "", usuario: "" });
    c = await svc.getById(conversacion._id);
    expect(c).to.include({ nombre: "Laura Pérez", usuario: "laura.p" });

    // Un mensaje nuevo sin nombre en el webhook no borra lo guardado.
    const r = await svc.registrarEntrante(entrante({ clienteId: "ig-perfil", nombre: undefined, metaMessageId: "perfil-2" }));
    expect(r.conversacion).to.include({ nombre: "Laura Pérez", usuario: "laura.p" });
  });

  it("eliminar borra solo esa conversación y sus mensajes; si el cliente vuelve a escribir, arranca de cero con el bot", async () => {
    const a = await svc.registrarEntrante(entrante({ clienteId: "ig-del-a", metaMessageId: "del-a1" }));
    await svc.registrarEntrante(entrante({ clienteId: "ig-del-a", metaMessageId: "del-a2", texto: "segundo" }));
    await svc.registrarRespuestaBot(a.conversacion._id, { texto: "respuesta del bot" });
    const b = await svc.registrarEntrante(entrante({ clienteId: "ig-del-b", metaMessageId: "del-b1" }));
    await svc.derivar(a.conversacion._id, { motivo: "compra", resumen: "x" });

    const r = await svc.eliminar(a.conversacion._id);
    expect(r.mensajesEliminados).to.equal(3);
    expect(await svc.getById(a.conversacion._id)).to.equal(null);
    expect(await MensajeClienteModel.countDocuments({ conversacionId: a.conversacion._id })).to.equal(0);

    // La otra conversación no se toca.
    expect(await svc.getById(b.conversacion._id)).to.not.equal(null);
    expect(await MensajeClienteModel.countDocuments({ conversacionId: b.conversacion._id })).to.equal(1);

    // Borrar algo que ya no existe no falla.
    expect(await svc.eliminar(a.conversacion._id)).to.equal(null);

    // Si el cliente escribe de nuevo, es una conversación nueva, atendida por el bot.
    const nueva = await svc.registrarEntrante(entrante({ clienteId: "ig-del-a", metaMessageId: "del-a3" }));
    expect(nueva.conversacion.estado).to.equal("bot");
    expect(String(nueva.conversacion._id)).to.not.equal(String(a.conversacion._id));
  });

  it("listar: más recientes primero, filtrando por estado", async () => {
    const derivadas = await svc.listar({ estado: "humano" });
    expect(derivadas.every((c) => c.estado === "humano")).to.equal(true);
    const todas = await svc.listar({});
    const fechas = todas.map((c) => c.ultimaActividad.getTime());
    expect(fechas).to.deep.equal([...fechas].sort((a, b) => b - a));
  });
});
