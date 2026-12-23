import { expect } from "chai";
import crypto from "node:crypto";
import {
  verificarSuscripcion,
  verificarFirma,
  parsearWebhook,
  dividirMensaje,
  enviarTexto,
  enviarImagen,
  urlImagenParaMeta,
  __setDormir,
  urlEnvio,
  urlPerfil,
  obtenerPerfil,
  LIMITE_BYTES_MENSAJE,
} from "../../../src/services/instagram.service.js";

const ENV = ["META_APP_SECRET", "META_VERIFY_TOKEN", "INSTAGRAM_ACCESS_TOKEN", "INSTAGRAM_MODO_PRUEBA", "INSTAGRAM_API_VERSION", "INSTAGRAM_ACCOUNT_ID"];
const respuesta = (status, body, headers = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
  headers: { get: (k) => headers[k.toLowerCase()] ?? null },
});

describe("instagram.service (canal Instagram del bot)", () => {
  const guardado = {};
  beforeEach(() => {
    ENV.forEach((k) => {
      guardado[k] = process.env[k];
      delete process.env[k];
    });
    __setDormir(async () => {});
  });
  afterEach(() => {
    ENV.forEach((k) => (guardado[k] === undefined ? delete process.env[k] : (process.env[k] = guardado[k])));
  });

  describe("verificarSuscripcion", () => {
    it("devuelve el challenge si el token coincide", () => {
      process.env.META_VERIFY_TOKEN = "secreto-verify";
      expect(verificarSuscripcion({ mode: "subscribe", token: "secreto-verify", challenge: "123" })).to.equal("123");
    });
    it("rechaza token distinto, modo distinto o sin token configurado", () => {
      process.env.META_VERIFY_TOKEN = "secreto-verify";
      expect(verificarSuscripcion({ mode: "subscribe", token: "otro", challenge: "1" })).to.equal(null);
      expect(verificarSuscripcion({ mode: "unsubscribe", token: "secreto-verify", challenge: "1" })).to.equal(null);
      delete process.env.META_VERIFY_TOKEN;
      expect(verificarSuscripcion({ mode: "subscribe", token: "", challenge: "1" })).to.equal(null);
    });
  });

  describe("verificarFirma", () => {
    const body = Buffer.from(JSON.stringify({ object: "instagram" }));
    const firma = (secret) => "sha256=" + crypto.createHmac("sha256", secret).update(body).digest("hex");

    it("acepta la firma correcta", () => {
      expect(verificarFirma(body, firma("app-secret"), "app-secret")).to.equal(true);
    });
    it("rechaza firma de otro secreto, sin prefijo, sin cuerpo o sin secreto", () => {
      expect(verificarFirma(body, firma("otro"), "app-secret")).to.equal(false);
      expect(verificarFirma(body, firma("app-secret").slice(7), "app-secret")).to.equal(false);
      expect(verificarFirma(undefined, firma("app-secret"), "app-secret")).to.equal(false);
      expect(verificarFirma(body, firma("app-secret"), "")).to.equal(false);
    });
  });

  describe("parsearWebhook", () => {
    const wh = (messaging) => ({ object: "instagram", entry: [{ id: "IGBIZ", time: 1, messaging }] });

    it("mensaje de texto del cliente", () => {
      const [ev] = parsearWebhook(
        wh([{ sender: { id: "C1" }, recipient: { id: "IGBIZ" }, timestamp: 1700000000000, message: { mid: "m1", text: "Hola" } }])
      );
      expect(ev).to.include({ tipo: "entrante", clienteId: "C1", metaMessageId: "m1", texto: "Hola", tipoMensaje: "texto" });
      expect(ev.fecha.getTime()).to.equal(1700000000000);
    });

    it("eco (lo mandó la cuenta): el cliente es el recipient", () => {
      const [ev] = parsearWebhook(
        wh([{ sender: { id: "IGBIZ" }, recipient: { id: "C1" }, message: { mid: "m2", text: "Te respondo yo", is_echo: true } }])
      );
      expect(ev).to.include({ tipo: "eco", clienteId: "C1", metaMessageId: "m2" });
    });

    it("adjuntos: imagen, audio y desconocido", () => {
      const evs = parsearWebhook(
        wh([
          { sender: { id: "C1" }, message: { mid: "a", attachments: [{ type: "image", payload: { url: "https://x/img.jpg" } }] } },
          { sender: { id: "C1" }, message: { mid: "b", attachments: [{ type: "audio", payload: { url: "https://x/a.mp4" } }] } },
          { sender: { id: "C1" }, message: { mid: "c", attachments: [{ type: "share", payload: {} }] } },
        ])
      );
      expect(evs.map((e) => e.tipoMensaje)).to.deep.equal(["imagen", "audio", "otro"]);
      expect(evs[0].mediaUrl).to.equal("https://x/img.jpg");
    });

    it("reacción a un mensaje: evento 'reaccion' (se anota, no se contesta)", () => {
      const [ev] = parsearWebhook(
        wh([{ sender: { id: "C1" }, recipient: { id: "IGBIZ" }, timestamp: 1700000000000, reaction: { mid: "m1", action: "react", reaction: "love", emoji: "❤️" } }])
      );
      expect(ev).to.include({ tipo: "entrante", clienteId: "C1", tipoMensaje: "reaccion", texto: "[Reaccionó ❤️ a un mensaje]" });
      expect(ev.metaMessageId).to.include("reaccion:m1:C1");
    });

    it("mención en una historia: tipo mencion_historia con texto descriptivo", () => {
      const [ev] = parsearWebhook(
        wh([{ sender: { id: "C1" }, message: { mid: "h1", attachments: [{ type: "story_mention", payload: { url: "https://x/s.jpg" } }] } }])
      );
      expect(ev).to.include({ tipoMensaje: "mencion_historia", texto: "[Te mencionó en una historia]" });
    });

    it("respuesta a una historia: el texto lleva el contexto; un emoji solo queda tal cual", () => {
      const evs = parsearWebhook(
        wh([
          { sender: { id: "C1" }, message: { mid: "r1", text: "¿Cuánto sale?", reply_to: { story: { id: "s1", url: "https://x/s" } } } },
          { sender: { id: "C1" }, message: { mid: "r2", text: "❤️", reply_to: { story: { id: "s1" } } } },
          { sender: { id: "C1" }, message: { mid: "r3", text: "Hola" } },
        ])
      );
      expect(evs.map((e) => e.texto)).to.deep.equal(["[Respondió a una historia nuestra] ¿Cuánto sale?", "❤️", "Hola"]);
    });

    it("ignora leídos, reacciones sacadas o de la propia cuenta, borrados, otros objetos y textos vacíos", () => {
      expect(
        parsearWebhook(
          wh([
            { sender: { id: "C1" }, read: { mid: "m1" } },
            { sender: { id: "C1" }, reaction: { mid: "m1", action: "unreact" } },
            { sender: { id: "IGBIZ" }, reaction: { mid: "m1", action: "react", emoji: "❤️" } },
            { sender: { id: "C1" }, message: { mid: "m3", is_deleted: true } },
            { sender: { id: "C1" }, message: { mid: "m4", text: "   " } },
          ])
        )
      ).to.deep.equal([]);
      expect(parsearWebhook({ object: "page", entry: [] })).to.deep.equal([]);
      expect(parsearWebhook(null)).to.deep.equal([]);
    });
  });

  describe("dividirMensaje", () => {
    it("un texto corto queda en una parte", () => {
      expect(dividirMensaje("  Hola  ")).to.deep.equal(["Hola"]);
      expect(dividirMensaje("")).to.deep.equal([]);
    });
    it("corta en partes de hasta 1000 bytes, por palabras y contando tildes", () => {
      const texto = Array.from({ length: 400 }, (_, i) => `mesañ${i}`).join(" ");
      const partes = dividirMensaje(texto);
      expect(partes.length).to.be.greaterThan(1);
      partes.forEach((p) => expect(Buffer.byteLength(p, "utf8")).to.be.at.most(LIMITE_BYTES_MENSAJE));
      expect(partes.join(" ")).to.equal(texto);
    });
    it("corta una palabra larguísima sin espacios", () => {
      const partes = dividirMensaje("á".repeat(700));
      partes.forEach((p) => expect(Buffer.byteLength(p, "utf8")).to.be.at.most(LIMITE_BYTES_MENSAJE));
      expect(partes.join("")).to.equal("á".repeat(700));
    });
  });

  describe("enviarImagen", () => {
    const FOTO = "https://res.cloudinary.com/demo/image/upload/v1/kiri.png";

    it("manda un attachment de imagen y devuelve el message_id", async () => {
      process.env.INSTAGRAM_ACCESS_TOKEN = "suat";
      process.env.INSTAGRAM_ACCOUNT_ID = "17841400000000000";
      const pedidos = [];
      const id = await enviarImagen({
        clienteId: "C1",
        url: "https://cdn.test/foto.jpg",
        fetchImpl: async (url, opts) => {
          pedidos.push({ url, opts });
          return respuesta(200, { recipient_id: "C1", message_id: "mid-img" });
        },
      });
      expect(id).to.equal("mid-img");
      expect(pedidos[0].url).to.equal("https://graph.facebook.com/v26.0/17841400000000000/messages");
      expect(pedidos[0].opts.headers.Authorization).to.equal("Bearer suat");
      expect(JSON.parse(pedidos[0].opts.body)).to.deep.equal({
        recipient: { id: "C1" },
        message: { attachment: { type: "image", payload: { url: "https://cdn.test/foto.jpg" } } },
      });
    });

    it("las fotos de Cloudinary se piden en JPG de hasta 1080 px", () => {
      expect(urlImagenParaMeta(FOTO)).to.equal("https://res.cloudinary.com/demo/image/upload/f_jpg,q_auto,w_1080/v1/kiri.png");
      expect(urlImagenParaMeta(urlImagenParaMeta(FOTO))).to.equal(urlImagenParaMeta(FOTO)); // no se duplica
      expect(urlImagenParaMeta("https://cdn.test/foto.jpg")).to.equal("https://cdn.test/foto.jpg");
    });

    it("modo prueba y forzarPrueba no llaman a Meta", async () => {
      process.env.INSTAGRAM_ACCESS_TOKEN = "tok";
      let llamadas = 0;
      const fetchImpl = async () => llamadas++;
      expect(await enviarImagen({ clienteId: "C1", url: FOTO, forzarPrueba: true, fetchImpl })).to.match(/^prueba-/);
      process.env.INSTAGRAM_MODO_PRUEBA = "true";
      expect(await enviarImagen({ clienteId: "C1", url: FOTO, fetchImpl })).to.match(/^prueba-/);
      expect(llamadas).to.equal(0);
    });

    it("solo acepta URLs https", async () => {
      for (const url of ["http://x.test/a.jpg", "", "javascript:alert(1)", null]) {
        let error;
        try {
          await enviarImagen({ clienteId: "C1", url, fetchImpl: async () => respuesta(200, { message_id: "x" }) });
        } catch (e) {
          error = e;
        }
        expect(error?.message, String(url)).to.match(/https/);
      }
    });

    it("reintenta errores transitorios y falla si Meta la rechaza, sin mostrar el token", async () => {
      process.env.INSTAGRAM_ACCESS_TOKEN = "token-secreto";
      let intentos = 0;
      const id = await enviarImagen({
        clienteId: "C1",
        url: FOTO,
        fetchImpl: async () => (++intentos < 2 ? respuesta(503, {}) : respuesta(200, { message_id: "mid-ok" })),
      });
      expect(id).to.equal("mid-ok");
      expect(intentos).to.equal(2);

      let error;
      try {
        await enviarImagen({ clienteId: "C1", url: FOTO, fetchImpl: async () => respuesta(400, { error: { code: 100, message: "URL de imagen inválida" } }) });
      } catch (e) {
        error = e;
      }
      expect(error.message).to.include("100 URL de imagen inválida");
      expect(error.message).to.not.include("token-secreto");
    });
  });

  describe("enviarTexto", () => {
    it("modo prueba: no llama a Meta", async () => {
      process.env.INSTAGRAM_MODO_PRUEBA = "true";
      let llamadas = 0;
      const ids = await enviarTexto({ clienteId: "C1", texto: "Hola", fetchImpl: async () => llamadas++ });
      expect(llamadas).to.equal(0);
      expect(ids).to.have.length(1);
      expect(ids[0]).to.match(/^prueba-/);
    });

    it("forzarPrueba también evita la llamada aunque haya token", async () => {
      process.env.INSTAGRAM_ACCESS_TOKEN = "tok";
      let llamadas = 0;
      await enviarTexto({ clienteId: "C1", texto: "Hola", forzarPrueba: true, fetchImpl: async () => llamadas++ });
      expect(llamadas).to.equal(0);
    });

    it("manda a /me/messages con el token y devuelve el message_id", async () => {
      process.env.INSTAGRAM_ACCESS_TOKEN = "tok";
      const pedidos = [];
      const ids = await enviarTexto({
        clienteId: "C1",
        texto: "Hola",
        fetchImpl: async (url, opts) => {
          pedidos.push({ url, opts });
          return respuesta(200, { recipient_id: "C1", message_id: "mid-1" });
        },
      });
      expect(ids).to.deep.equal(["mid-1"]);
      expect(pedidos[0].url).to.equal("https://graph.instagram.com/v26.0/me/messages");
      expect(pedidos[0].opts.headers.Authorization).to.equal("Bearer tok");
      expect(JSON.parse(pedidos[0].opts.body)).to.deep.equal({ recipient: { id: "C1" }, message: { text: "Hola" } });
    });

    it("Unified login: con INSTAGRAM_ACCOUNT_ID manda a graph.facebook.com/<id>/messages", async () => {
      process.env.INSTAGRAM_ACCESS_TOKEN = "suat";
      process.env.INSTAGRAM_ACCOUNT_ID = "17841400000000000";
      let url;
      const ids = await enviarTexto({
        clienteId: "C1",
        texto: "Hola",
        fetchImpl: async (u) => {
          url = u;
          return respuesta(200, { recipient_id: "C1", message_id: "mid-2" });
        },
      });
      expect(url).to.equal("https://graph.facebook.com/v26.0/17841400000000000/messages");
      expect(ids).to.deep.equal(["mid-2"]);
    });

    it("INSTAGRAM_ACCOUNT_ID inválido: no arma la URL", () => {
      process.env.INSTAGRAM_ACCOUNT_ID = "123/../otra";
      expect(() => urlEnvio()).to.throw("solo números");
      process.env.INSTAGRAM_ACCOUNT_ID = "";
      expect(urlEnvio()).to.equal("https://graph.instagram.com/v26.0/me/messages");
    });

    it("reintenta ante 429 y 500", async () => {
      process.env.INSTAGRAM_ACCESS_TOKEN = "tok";
      const cola = [respuesta(429, {}), respuesta(500, {}), respuesta(200, { message_id: "ok" })];
      const ids = await enviarTexto({ clienteId: "C1", texto: "Hola", fetchImpl: async () => cola.shift() });
      expect(ids).to.deep.equal(["ok"]);
    });

    it("lanza ante un error que no es transitorio, sin reintentar", async () => {
      process.env.INSTAGRAM_ACCESS_TOKEN = "tok";
      let llamadas = 0;
      try {
        await enviarTexto({
          clienteId: "C1",
          texto: "Hola",
          fetchImpl: async () => {
            llamadas++;
            return respuesta(400, { error: { code: 10, message: "Fuera de la ventana" } });
          },
        });
        expect.fail("debía lanzar");
      } catch (err) {
        expect(err.message).to.include("Fuera de la ventana");
        expect(llamadas).to.equal(1);
      }
    });

    it("lanza si no hay token", async () => {
      try {
        await enviarTexto({ clienteId: "C1", texto: "Hola", fetchImpl: async () => respuesta(200, {}) });
        expect.fail("debía lanzar");
      } catch (err) {
        expect(err.message).to.include("INSTAGRAM_ACCESS_TOKEN");
      }
    });
  });

  describe("obtenerPerfil (nombre y @usuario del cliente)", () => {
    it("urlPerfil: Instagram Login por defecto y Facebook Login con INSTAGRAM_ACCOUNT_ID; el id solo con números", () => {
      expect(urlPerfil("1789")).to.equal("https://graph.instagram.com/v26.0/1789?fields=name,username");
      process.env.INSTAGRAM_ACCOUNT_ID = "555";
      process.env.INSTAGRAM_API_VERSION = "v30.0";
      expect(urlPerfil("1789")).to.equal("https://graph.facebook.com/v30.0/1789?fields=name,username");
      expect(() => urlPerfil("1789/../me")).to.throw("solo números");
    });

    it("pide el perfil con el token en el header y devuelve nombre y usuario sin arroba", async () => {
      process.env.INSTAGRAM_ACCESS_TOKEN = "tok-secreto";
      const pedidos = [];
      const fetchImpl = async (url, opts) => {
        pedidos.push({ url, auth: opts.headers.Authorization });
        return respuesta(200, { name: " Laura Pérez ", username: "@laura.p", id: "1789" });
      };
      const r = await obtenerPerfil({ clienteId: "1789", fetchImpl });
      expect(r).to.deep.equal({ nombre: "Laura Pérez", usuario: "laura.p" });
      expect(pedidos).to.deep.equal([{ url: "https://graph.instagram.com/v26.0/1789?fields=name,username", auth: "Bearer tok-secreto" }]);
      expect(pedidos[0].url).to.not.include("tok-secreto");
    });

    it("alcanza con uno de los dos datos", async () => {
      process.env.INSTAGRAM_ACCESS_TOKEN = "t";
      expect(await obtenerPerfil({ clienteId: "1", fetchImpl: async () => respuesta(200, { username: "solo_usuario" }) })).to.deep.equal({ nombre: "", usuario: "solo_usuario" });
      expect(await obtenerPerfil({ clienteId: "1", fetchImpl: async () => respuesta(200, {}) })).to.equal(null);
    });

    it("nunca lanza: error de Meta, red caída, sin token, modo prueba o id raro → null y sin llamar a Meta cuando no hace falta", async () => {
      let llamadas = 0;
      const contar = (fn) => async (...a) => {
        llamadas++;
        return fn(...a);
      };
      // sin token
      expect(await obtenerPerfil({ clienteId: "1", fetchImpl: contar(async () => respuesta(200, { name: "x" })) })).to.equal(null);
      expect(llamadas).to.equal(0);

      process.env.INSTAGRAM_ACCESS_TOKEN = "t";
      expect(await obtenerPerfil({ clienteId: "1", fetchImpl: contar(async () => respuesta(400, { error: { code: 100, message: "sin permiso" } })) })).to.equal(null);
      expect(await obtenerPerfil({ clienteId: "1", fetchImpl: contar(async () => { throw new Error("red caída"); }) })).to.equal(null);
      expect(llamadas).to.equal(2); // un solo intento cada uno, sin reintentos

      expect(await obtenerPerfil({ clienteId: "prueba-seba", fetchImpl: contar(async () => respuesta(200, { name: "x" })) })).to.equal(null);
      expect(await obtenerPerfil({ clienteId: "1", forzarPrueba: true, fetchImpl: contar(async () => respuesta(200, { name: "x" })) })).to.equal(null);
      process.env.INSTAGRAM_MODO_PRUEBA = "true";
      expect(await obtenerPerfil({ clienteId: "1", fetchImpl: contar(async () => respuesta(200, { name: "x" })) })).to.equal(null);
      expect(llamadas).to.equal(2);
    });
  });
});
