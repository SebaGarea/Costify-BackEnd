import { expect } from "chai";
import { crearCanalInstagram } from "../../../src/services/canalInstagram.service.js";
import { dividirMensaje } from "../../../src/services/instagram.service.js";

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

  describe("eco del bot cuando el id de Meta no coincide (login unificado)", () => {
    // El id que devuelve la API al enviar (mid-bot-*) NO es el mid del eco (eco-*): hay que reconocerlo por contenido.
    const TEXTO = "Tenemos la mesa Kiri-Khan a $450.000. ¿Querés que te mande la foto?";
    let reloj;
    const canal = ({ decision, enviar, enviarImagen } = {}) =>
      crearCanalInstagram({
        conversaciones,
        bot: { procesarMensaje: async () => decision ?? { accion: "responder", texto: TEXTO } },
        enviar: enviar ?? (async ({ texto }) => dividirMensaje(texto).map((_, i) => `mid-bot-${i}`)),
        enviarImagen: enviarImagen ?? (async () => "mid-bot-img"),
        aviso: { avisar: async () => {} },
        esperaEcoMs: 0,
        ahora: () => reloj,
      });
    const eco = (extra = {}) => ({ tipo: "eco", clienteId: "C1", metaMessageId: "eco-1", texto: TEXTO, tipoMensaje: "texto", ...extra });

    beforeEach(() => {
      reloj = 1_000_000;
    });

    it("el eco de la respuesta de texto del bot NO se toma como una persona", async () => {
      const c = canal();
      await c.procesarEvento(entrante());
      expect(await c.procesarEvento(eco())).to.deep.equal({ eco: "bot" });
      expect(humanos).to.have.length(0);
    });

    it("tolera que Meta cambie espacios, saltos de línea o comillas", async () => {
      const c = canal({ decision: { accion: "responder", texto: 'Sale $450.000.\n¿Te sirve "así"?' } });
      await c.procesarEvento(entrante());
      expect(await c.procesarEvento(eco({ texto: "Sale $450.000. ¿Te sirve “así”?" }))).to.deep.equal({ eco: "bot" });
      expect(humanos).to.have.length(0);
    });

    it("un mensaje largo se manda en partes y cada eco se reconoce", async () => {
      const largo = Array.from({ length: 90 }, (_, i) => `Frase número ${i} del presupuesto con detalle.`).join(" ");
      const partes = dividirMensaje(largo);
      expect(partes.length).to.be.greaterThan(1);
      const c = canal({ decision: { accion: "responder", texto: largo } });
      await c.procesarEvento(entrante());
      for (const [i, parte] of partes.entries()) {
        expect(await c.procesarEvento(eco({ metaMessageId: `eco-${i}`, texto: parte })), `parte ${i}`).to.deep.equal({ eco: "bot" });
      }
      expect(humanos).to.have.length(0);
    });

    it("el eco de una foto del bot (otro mid, sin texto) tampoco pausa al bot", async () => {
      const c = canal({ decision: { accion: "responder", texto: TEXTO, fotos: ["https://x.test/kiri.jpg"] } });
      await c.procesarEvento(entrante());
      expect(await c.procesarEvento(eco())).to.deep.equal({ eco: "bot" });
      expect(await c.procesarEvento(eco({ metaMessageId: "eco-foto", texto: "", tipoMensaje: "imagen" }))).to.deep.equal({ eco: "bot" });
      expect(humanos).to.have.length(0);
    });

    it("recorrido completo desde el payload de Meta: mensaje → respuesta + foto → ecos → conversación sigue en bot", async () => {
      const c = canal({ decision: { accion: "responder", texto: TEXTO, fotos: ["https://x.test/kiri.jpg"] } });
      await c.procesarWebhook({
        object: "instagram",
        entry: [{ messaging: [{ sender: { id: "C1" }, recipient: { id: "B" }, timestamp: 1, message: { mid: "in-1", text: "Valor de la kirikan?" } }] }],
      });
      const r = await c.procesarWebhook({
        object: "instagram",
        entry: [
          {
            messaging: [
              { sender: { id: "B" }, recipient: { id: "C1" }, timestamp: 2, message: { mid: "eco-texto", is_echo: true, text: TEXTO } },
              { sender: { id: "B" }, recipient: { id: "C1" }, timestamp: 3, message: { mid: "eco-img", is_echo: true, attachments: [{ type: "image", payload: { url: "https://lookaside.fbsbx.com/x" } }] } },
            ],
          },
        ],
      });
      expect(r).to.deep.equal([{ eco: "bot" }, { eco: "bot" }]);
      expect(humanos).to.have.length(0);
    });

    it("el mismo eco reenviado por Meta (mismo mid) se sigue reconociendo", async () => {
      const c = canal();
      await c.procesarEvento(entrante());
      expect(await c.procesarEvento(eco())).to.deep.equal({ eco: "bot" });
      expect(await c.procesarEvento(eco())).to.deep.equal({ eco: "bot" });
      expect(humanos).to.have.length(0);
    });

    it("una persona que escribe otra cosa desde la app SÍ pausa al bot", async () => {
      const c = canal();
      await c.procesarEvento(entrante());
      await c.procesarEvento(eco());
      const r = await c.procesarEvento(eco({ metaMessageId: "eco-persona", texto: "Hola, soy Sebi, te paso el precio por acá" }));
      expect(r).to.deep.equal({ eco: "humano" });
      expect(humanos).to.have.length(1);
    });

    it("cada envío reconoce un solo eco: si una persona repite el mismo texto después, cuenta como persona", async () => {
      const c = canal();
      await c.procesarEvento(entrante());
      expect(await c.procesarEvento(eco({ metaMessageId: "eco-a" }))).to.deep.equal({ eco: "bot" });
      expect(await c.procesarEvento(eco({ metaMessageId: "eco-b" }))).to.deep.equal({ eco: "humano" });
    });

    it("no confunde clientes: el mismo texto dirigido a otra persona es de una persona", async () => {
      const c = canal();
      await c.procesarEvento(entrante());
      expect(await c.procesarEvento(eco({ clienteId: "OTRO", metaMessageId: "eco-otro" }))).to.deep.equal({ eco: "humano" });
    });

    it("pasada la ventana, un eco con ese texto ya no se asocia al bot", async () => {
      const c = canal();
      await c.procesarEvento(entrante());
      reloj += 6 * 60 * 1000;
      expect(await c.procesarEvento(eco())).to.deep.equal({ eco: "humano" });
    });

    it("si el envío falló, no queda anotado: ese texto después es de una persona", async () => {
      const c = canal({
        enviar: async () => {
          throw new Error("Meta caído");
        },
      });
      await c.procesarEvento(entrante());
      expect(await c.procesarEvento(eco())).to.deep.equal({ eco: "humano" });
    });

    it("el modo prueba no anota nada (no sale nada a Meta)", async () => {
      const c = canal();
      await c.procesarEvento(entrante(), { forzarPrueba: true });
      expect(await c.procesarEvento(eco())).to.deep.equal({ eco: "humano" });
    });

    it("una foto que no se pudo enviar no deja anotado su eco", async () => {
      const c = canal({
        decision: { accion: "responder", texto: TEXTO, fotos: ["https://x.test/kiri.jpg"] },
        enviarImagen: async () => {
          throw new Error("Meta rechazó la imagen");
        },
      });
      await c.procesarEvento(entrante());
      expect(await c.procesarEvento(eco())).to.deep.equal({ eco: "bot" });
      expect(await c.procesarEvento(eco({ metaMessageId: "eco-foto", texto: "", tipoMensaje: "imagen" }))).to.deep.equal({ eco: "humano" });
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

  describe("nombre y usuario del cliente", () => {
    const conPerfil = ({ perfil, conversacion } = {}) => {
      const pedidos = [];
      const actualizaciones = [];
      if (conversacion) Object.assign(conv, conversacion);
      conversaciones.actualizarPerfil = async (id, p) => actualizaciones.push({ id, ...p });
      let t = 1_000_000;
      const canal = crearCanalInstagram({
        conversaciones,
        bot: { procesarMensaje: async () => ({ accion: "responder", texto: "Sale $100.000" }) },
        enviar: async () => ["mid-bot-1"],
        obtenerPerfil: async (p) => {
          pedidos.push(p.clienteId);
          return typeof perfil === "function" ? perfil() : perfil;
        },
        aviso: { avisar: async () => {} },
        esperaEcoMs: 0,
        ahora: () => t,
      });
      return { canal, pedidos, actualizaciones, avanzar: (ms) => (t += ms) };
    };

    it("la primera vez que escribe, pide el perfil y lo guarda en la conversación", async () => {
      const { canal, pedidos, actualizaciones } = conPerfil({ perfil: { nombre: "Laura", usuario: "laura.p" } });
      const r = await canal.procesarEvento(entrante());
      expect(r.envio.enviado).to.equal(true);
      expect(pedidos).to.deep.equal(["C1"]);
      expect(actualizaciones).to.deep.equal([{ id: "c1", nombre: "Laura", usuario: "laura.p" }]);
    });

    it("no lo pide si la conversación ya tiene nombre y usuario", async () => {
      const { canal, pedidos } = conPerfil({ perfil: { nombre: "X", usuario: "x" }, conversacion: { nombre: "Laura", usuario: "laura.p" } });
      await canal.procesarEvento(entrante());
      expect(pedidos).to.have.length(0);
    });

    it("si Meta no lo da, no vuelve a pedirlo en cada mensaje: reintenta recién pasada una hora", async () => {
      const { canal, pedidos, actualizaciones, avanzar } = conPerfil({ perfil: null });
      await canal.procesarEvento(entrante({ metaMessageId: "a" }));
      await canal.procesarEvento(entrante({ metaMessageId: "b" }));
      expect(pedidos).to.have.length(1);
      avanzar(61 * 60 * 1000);
      await canal.procesarEvento(entrante({ metaMessageId: "c" }));
      expect(pedidos).to.have.length(2);
      expect(actualizaciones).to.have.length(0);
    });

    it("en modo prueba no pide nada, y un error al pedirlo no frena la respuesta", async () => {
      const prueba = conPerfil({ perfil: { nombre: "X", usuario: "x" } });
      await prueba.canal.procesarEvento(entrante(), { forzarPrueba: true });
      expect(prueba.pedidos).to.have.length(0);

      const roto = conPerfil({ perfil: () => { throw new Error("Meta caído"); } });
      const r = await roto.canal.procesarEvento(entrante());
      expect(r.envio.enviado).to.equal(true);
      expect(roto.actualizaciones).to.have.length(0);
    });

    it("el aviso de derivación sale con el perfil ya guardado", async () => {
      const orden = [];
      conversaciones.actualizarPerfil = async () => orden.push("perfil");
      conversaciones.getById = async () => {
        orden.push("getById");
        return conv;
      };
      const canalConAviso = crearCanalInstagram({
        conversaciones,
        bot: { procesarMensaje: async () => ({ accion: "derivar", texto: "Te paso con una persona" }) },
        enviar: async () => ["mid-1"],
        obtenerPerfil: async () => ({ nombre: "Laura", usuario: "laura.p" }),
        aviso: { avisar: async () => orden.push("aviso") },
        esperaEcoMs: 0,
      });
      await canalConAviso.procesarEvento(entrante());
      expect(orden).to.include("perfil");
      expect(orden.indexOf("perfil")).to.be.lessThan(orden.indexOf("aviso"));
    });
  });
});
