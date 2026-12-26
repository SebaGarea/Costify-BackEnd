import { expect } from "chai";
import sinon from "sinon";
import { parsearWebhook } from "../../../src/services/instagram.service.js";
import { crearBotVentas } from "../../../src/services/botVentas.service.js";

const wh = (messaging) => ({ object: "instagram", entry: [{ id: "B", messaging }] });
const AHORA = new Date("2026-12-25T20:00:00Z");

describe("Anuncios e historias", () => {
  it("parsea el referral de un anuncio y la respuesta a una historia", () => {
    const [a, h] = parsearWebhook(
      wh([
        { sender: { id: "C1" }, message: { mid: "a1", text: "Hola", referral: { source: "ADS", ad_id: "99", ads_context_data: { ad_title: "Mesa", photo_url: "https://x/f.jpg" } } } },
        { sender: { id: "C1" }, message: { mid: "h1", text: "Hola", reply_to: { story: { id: "s1", url: "https://x/s" } } } },
      ])
    );
    expect(a.origen).to.deep.equal({ tipo: "anuncio", id: "99", titulo: "Mesa", imagenUrl: "https://x/f.jpg" });
    expect(h.origen).to.include({ tipo: "historia", id: "s1" });
  });

  it("la tarjeta del anuncio (sin texto ni link) no deriva y queda como anuncio; un archivo real no", () => {
    const [a, b] = parsearWebhook(
      wh([
        { sender: { id: "C1" }, message: { mid: "u1", attachments: [{ type: "template", payload: {} }] } },
        { sender: { id: "C1" }, message: { mid: "u2", attachments: [{ type: "file", payload: { url: "https://x/a.pdf" } }] } },
      ])
    );
    expect(a.sinContenido).to.equal(true);
    expect(a.origen).to.include({ tipo: "anuncio", id: "sin-identificar" });
    expect(b.sinContenido).to.equal(undefined);
    expect(b.origen).to.equal(undefined);
  });

  it("tarjeta vacía como archivo o publicación: tampoco deriva", () => {
    for (const type of ["file", "share"]) {
      const [e] = parsearWebhook(wh([{ sender: { id: "C1" }, message: { mid: "v1", attachments: [{ type }] } }]));
      expect(e.sinContenido).to.equal(true);
    }
  });

  const armar = (origen) => {
    const fotos = [];
    const executeTool = sinon.spy(async (nombre, { id }) => {
      if (nombre === "verProducto") return { encontrado: true, producto: { id, nombre: "Kiri-Khan", precio: 410000 } };
      fotos.push(`https://x/${id}.jpg`);
      return { enviada: true };
    });
    const conversaciones = {
      contarMensajesCliente: sinon.stub().resolves(1),
      historialParaIA: sinon.stub().resolves([{ role: "user", content: "Quiero más información" }]),
      derivar: sinon.stub().resolves(),
      marcarOrigenPresentado: sinon.stub().resolves(),
    };
    const responder = sinon.stub().resolves({ ok: true, texto: "Sale $410.000" });
    const bot = crearBotVentas({
      conversaciones,
      responder,
      crearHerramientas: () => ({ tools: [], executeTool, derivacion: () => null, fotos: () => fotos }),
      getInfoPublica: async () => ({ botActivo: true, botActivoPorCanal: { instagram: true }, infoPublica: {} }),
      origenes: { porClave: sinon.stub().resolves(origen) },
      ahora: () => AHORA,
    });
    return { bot, responder, conversaciones, executeTool };
  };
  const conv = (extra) => ({ _id: "c", canal: "instagram", clienteId: "C1", estado: "bot", origenClave: "historia:s1", origenEn: AHORA, ...extra });
  const mensaje = { tipo: "texto", texto: "Quiero más información" };

  it("con producto asignado contesta con sus datos y manda las fotos una sola vez", async () => {
    const { bot, responder, conversaciones, executeTool } = armar({ tipo: "historia", productos: ["p1"] });
    const r = await bot.procesarMensaje({ conversacion: conv(), mensaje });
    expect(r.fotos).to.deep.equal(["https://x/p1.jpg"]);
    expect(responder.firstCall.args[0].contexto).to.include("410000");
    expect(executeTool.calledWith("enviarFotoProducto", { id: "p1", todas: true })).to.equal(true);
    expect(conversaciones.marcarOrigenPresentado.calledOnce).to.equal(true);

    const otra = armar({ tipo: "historia", productos: ["p1"] });
    const r2 = await otra.bot.procesarMensaje({ conversacion: conv({ origenPresentado: true }), mensaje });
    expect(r2.fotos).to.equal(undefined);
  });

  it("con varios productos manda una foto de cada uno", async () => {
    const { bot, executeTool } = armar({ tipo: "historia", productos: ["p1", "p2"] });
    const r = await bot.procesarMensaje({ conversacion: conv(), mensaje });
    expect(r.fotos).to.have.length(2);
    expect(executeTool.calledWith("enviarFotoProducto", { id: "p2" })).to.equal(true);
  });

  it("sin producto asignado, o con el origen vencido, contesta como siempre", async () => {
    const sin = armar({ tipo: "historia", productos: [] });
    await sin.bot.procesarMensaje({ conversacion: conv(), mensaje });
    expect(sin.responder.firstCall.args[0]).to.not.have.property("contexto");

    const vencido = armar({ tipo: "historia", productos: ["p1"] });
    await vencido.bot.procesarMensaje({ conversacion: conv({ origenEn: new Date(AHORA.getTime() - 49 * 3600e3) }), mensaje });
    expect(vencido.responder.firstCall.args[0]).to.not.have.property("contexto");
  });
});
