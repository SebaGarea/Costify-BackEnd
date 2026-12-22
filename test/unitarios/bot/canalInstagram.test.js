import { expect } from "chai";
import { crearCanalInstagram } from "../../../src/services/canalInstagram.service.js";

const enVentana = () => new Date(Date.now() + 60 * 60 * 1000);

describe("canalInstagram.service (webhook → bot → envío)", () => {
  let conv;
  let guardados;
  let derivaciones;
  let avisos;
  let humanos;
  let conversaciones;

  beforeEach(() => {
    conv = { _id: "c1", canal: "instagram", clienteId: "C1", estado: "bot", ventana24hHasta: enVentana() };
    guardados = [];
    derivaciones = [];
    avisos = [];
    humanos = [];
    conversaciones = {
      registrarEntrante: async ({ metaMessageId }) =>
        metaMessageId === "dup" ? { duplicado: true } : { duplicado: false, conversacion: conv, mensaje: { tipo: "texto", texto: "x" } },
      registrarRespuestaBot: async (id, m) => guardados.push({ id, ...m }),
      derivar: async (id, d) => derivaciones.push({ id, ...d }),
      registrarRespuestaHumana: async (ev) => {
        humanos.push(ev);
        return { duplicado: ev.metaMessageId === "ya-guardado" };
      },
      getById: async () => ({ ...conv, estado: "humano" }),
    };
  });

  const crear = ({ decision, enviar } = {}) =>
    crearCanalInstagram({
      conversaciones,
      bot: { procesarMensaje: async () => decision ?? { accion: "responder", texto: "Sale $100.000" } },
      enviar: enviar ?? (async ({ texto }) => (texto ? ["mid-bot-1"] : [])),
      aviso: { avisar: async (c) => avisos.push(c) },
      esperaEcoMs: 0,
    });

  const entrante = (extra = {}) => ({ tipo: "entrante", clienteId: "C1", metaMessageId: "m1", texto: "¿Precio?", tipoMensaje: "texto", ...extra });

  it("responde y guarda la respuesta con el id de Meta", async () => {
    const r = await crear().procesarEvento(entrante());
    expect(r.decision.accion).to.equal("responder");
    expect(r.envio.enviado).to.equal(true);
    expect(guardados).to.deep.equal([{ id: "c1", texto: "Sale $100.000", metaMessageId: "mid-bot-1" }]);
    expect(avisos).to.have.length(0);
  });

  describe("fotos del producto", () => {
    const FOTOS = ["https://x.test/a.jpg", "https://x.test/b.jpg"];
    const conFotos = (extra = {}) =>
      crearCanalInstagram({
        conversaciones,
        bot: { procesarMensaje: async () => ({ accion: "responder", texto: "Sale $100.000", fotos: FOTOS }) },
        enviar: async () => ["mid-texto"],
        enviarImagen: async ({ url }) => `mid-${url.split("/").pop()}`,
        aviso: { avisar: async () => {} },
        esperaEcoMs: 0,
        ...extra,
      });

    it("manda el texto y después cada foto, y las guarda como mensajes del bot", async () => {
      const r = await conFotos().procesarEvento(entrante());
      expect(r.envio.enviado).to.equal(true);
      expect(r.envio.fotos).to.deep.equal(FOTOS);
      expect(guardados.map((g) => [g.tipo ?? "texto", g.metaMessageId])).to.deep.equal([
        ["texto", "mid-texto"],
        ["imagen", "mid-a.jpg"],
        ["imagen", "mid-b.jpg"],
      ]);
      expect(guardados[1].mediaUrl).to.equal(FOTOS[0]);
      expect(derivaciones).to.have.length(0);
    });

    it("el eco de una foto del bot no se toma como respuesta de una persona", async () => {
      const canal = conFotos();
      await canal.procesarEvento(entrante());
      const eco = await canal.procesarEvento({ tipo: "eco", clienteId: "C1", metaMessageId: "mid-a.jpg", texto: "", tipoMensaje: "imagen" });
      expect(eco).to.deep.equal({ eco: "bot" });
      expect(humanos).to.have.length(0);
    });

    it("si una foto falla, sigue con las demás y no deriva (el texto ya salió)", async () => {
      const canal = conFotos({
        enviarImagen: async ({ url }) => {
          if (url.endsWith("a.jpg")) throw new Error("Meta rechazó la imagen");
          return "mid-b.jpg";
        },
      });
      const r = await canal.procesarEvento(entrante());
      expect(r.envio.fotos).to.deep.equal([FOTOS[1]]);
      expect(derivaciones).to.have.length(0);
      expect(guardados.filter((g) => g.tipo === "imagen")).to.have.length(1);
    });

    it("si el texto no se pudo enviar, no manda fotos", async () => {
      let imagenes = 0;
      const canal = conFotos({
        enviar: async () => {
          throw new Error("Meta caído");
        },
        enviarImagen: async () => imagenes++,
      });
      await canal.procesarEvento(entrante());
      expect(imagenes).to.equal(0);
    });

    it("sin fotos: no llama a enviarImagen", async () => {
      let imagenes = 0;
      await crear().procesarEvento(entrante());
      const canal = crearCanalInstagram({
        conversaciones,
        bot: { procesarMensaje: async () => ({ accion: "responder", texto: "Hola" }) },
        enviar: async () => ["m"],
        enviarImagen: async () => imagenes++,
        aviso: { avisar: async () => {} },
        esperaEcoMs: 0,
      });
      await canal.procesarEvento(entrante({ metaMessageId: "m2" }));
      expect(imagenes).to.equal(0);
    });
  });

  it("mensaje repetido por Meta: no hace nada", async () => {
    const r = await crear().procesarEvento(entrante({ metaMessageId: "dup" }));
    expect(r.decision.razon).to.equal("duplicado");
    expect(guardados).to.have.length(0);
  });

  it("bot apagado: no envía nada", async () => {
    let enviados = 0;
    const canal = crear({ decision: { accion: "nada", razon: "bot_apagado" }, enviar: async () => enviados++ });
    await canal.procesarEvento(entrante());
    expect(enviados).to.equal(0);
  });

  it("deriva: envía el aviso al cliente y avisa al dueño", async () => {
    await crear({ decision: { accion: "derivar", motivo: "compra", texto: "Te paso con una persona" } }).procesarEvento(entrante());
    expect(guardados[0].texto).to.equal("Te paso con una persona");
    expect(avisos).to.have.length(1);
    expect(avisos[0].estado).to.equal("humano");
  });

  it("modo prueba: deriva pero no manda avisos reales", async () => {
    await crear({ decision: { accion: "derivar", motivo: "compra", texto: "Te paso" } }).procesarEvento(entrante(), { forzarPrueba: true });
    expect(avisos).to.have.length(0);
  });

  it("si Meta rechaza el envío: guarda lo que iba a decir, deriva por error_envio y avisa", async () => {
    const canal = crear({
      enviar: async () => {
        throw new Error("Instagram rechazó el mensaje: 10");
      },
    });
    const r = await canal.procesarEvento(entrante());
    expect(r.envio).to.include({ enviado: false, motivo: "error_envio" });
    expect(guardados[0]).to.deep.equal({ id: "c1", texto: "Sale $100.000" });
    expect(derivaciones[0].motivo).to.equal("error_envio");
    expect(avisos).to.have.length(1);
  });

  it("fuera de la ventana de 24 h no envía", async () => {
    conv.ventana24hHasta = new Date(Date.now() - 1000);
    let enviados = 0;
    const r = await crear({ enviar: async () => enviados++ }).procesarEvento(entrante());
    expect(r.envio.motivo).to.equal("fuera_de_ventana");
    expect(enviados).to.equal(0);
  });

  it("respuesta larga: una fila por parte, cada una con su id", async () => {
    const texto = "palabra ".repeat(200).trim();
    const canal = crear({ decision: { accion: "responder", texto }, enviar: async () => ["a", "b"] });
    await canal.procesarEvento(entrante());
    expect(guardados.map((g) => g.metaMessageId)).to.deep.equal(["a", "b"]);
  });

  it("eco de algo que mandó el bot: se ignora", async () => {
    const canal = crear();
    await canal.procesarEvento(entrante());
    const r = await canal.procesarEvento({ tipo: "eco", clienteId: "C1", metaMessageId: "mid-bot-1", texto: "Sale $100.000" });
    expect(r.eco).to.equal("bot");
    expect(humanos).to.have.length(0);
  });

  it("eco ya guardado en la base: es del bot", async () => {
    const r = await crear().procesarEvento({ tipo: "eco", clienteId: "C1", metaMessageId: "ya-guardado", texto: "x" });
    expect(r.eco).to.equal("bot");
  });

  it("eco de algo que escribió una persona desde la app: se guarda como humano", async () => {
    const r = await crear().procesarEvento({ tipo: "eco", clienteId: "C1", metaMessageId: "m-persona", texto: "Hola, soy Sebi" });
    expect(r.eco).to.equal("humano");
    expect(humanos[0]).to.include({ canal: "instagram", clienteId: "C1", texto: "Hola, soy Sebi" });
  });

  it("un error no se propaga (el webhook ya respondió 200)", async () => {
    conversaciones.registrarEntrante = async () => {
      throw new Error("Mongo caído");
    };
    const r = await crear().procesarEvento(entrante());
    expect(r.error).to.equal("Mongo caído");
  });

  it("procesarWebhook parsea y procesa cada mensaje", async () => {
    const r = await crear().procesarWebhook({
      object: "instagram",
      entry: [{ messaging: [{ sender: { id: "C1" }, recipient: { id: "B" }, message: { mid: "m9", text: "Hola" } }] }],
    });
    expect(r).to.have.length(1);
    expect(r[0].decision.accion).to.equal("responder");
  });
});
