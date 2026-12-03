import { expect } from "chai";
import request from "supertest";
import sinon from "sinon";
import { configuracionService } from "../../src/services/configuracion.service.js";

const { default: app } = await import("../../src/app.js");

const setAuthHandler = globalThis.__setAuthHandler;
const resetAuthHandler = globalThis.__resetAuthHandler;
const como = (role) =>
  setAuthHandler((req, _res, next) => {
    req.user = { _id: "u1", role };
    next();
  });

const CONFIG = {
  precioPinturaM2: 15000,
  perfilNegocio: "interno",
  infoPublica: { envios: "CABA", faq: [] },
  botActivo: false,
  botActivoPorCanal: { instagram: false, messenger: false, whatsapp: false },
};

describe("Integración - Configuración: bot de ventas", () => {
  let sandbox;
  beforeEach(() => {
    sandbox = sinon.createSandbox();
    como("admin");
  });
  afterEach(() => {
    sandbox.restore();
    resetAuthHandler();
  });

  describe("permisos (solo admin)", () => {
    it("PUT con campos del bot siendo user responde 403 y no guarda", async () => {
      como("user");
      const update = sandbox.stub(configuracionService, "update");
      for (const body of [{ infoPublica: { envios: "x" } }, { botActivo: true }, { botActivoPorCanal: { whatsapp: true } }]) {
        const res = await request(app).put("/api/configuracion").send(body);
        expect(res.status, JSON.stringify(body)).to.equal(403);
        expect(res.body.mensaje).to.equal("Solo un administrador puede modificar el bot de ventas");
      }
      expect(update.called).to.equal(false);
    });

    it("PUT de otros campos siendo user sigue funcionando", async () => {
      como("user");
      const update = sandbox.stub(configuracionService, "update").resolves({ perfilNegocio: "nuevo" });
      const res = await request(app).put("/api/configuracion").send({ perfilNegocio: "nuevo" });
      expect(res.status).to.equal(200);
      expect(update.firstCall.args[0]).to.deep.equal({ perfilNegocio: "nuevo" });
    });

    it("GET /info-publica siendo user responde 403", async () => {
      como("user");
      const res = await request(app).get("/api/configuracion/info-publica");
      expect(res.status).to.equal(403);
    });

    it("GET /configuracion oculta los campos del bot a quien no es admin", async () => {
      sandbox.stub(configuracionService, "get").resolves(CONFIG);
      como("user");
      const user = await request(app).get("/api/configuracion");
      expect(user.body).to.not.have.any.keys("infoPublica", "botActivo", "botActivoPorCanal");
      expect(user.body.perfilNegocio).to.equal("interno");

      como("admin");
      const admin = await request(app).get("/api/configuracion");
      expect(admin.body).to.include.keys("infoPublica", "botActivo", "botActivoPorCanal");
    });
  });

  describe("GET /api/configuracion/info-publica", () => {
    it("devuelve solo la parte pública con defaults (sin perfilNegocio)", async () => {
      sandbox.stub(configuracionService, "getInfoPublica").callThrough();
      const { ConfiguracionDAOMongo } = await import("../../src/dao/ConfiguracionDAOMongo.js");
      sandbox.stub(ConfiguracionDAOMongo, "get").resolves(CONFIG);

      const res = await request(app).get("/api/configuracion/info-publica");

      expect(res.status).to.equal(200);
      expect(res.body).to.have.all.keys("infoPublica", "botActivo", "botActivoPorCanal");
      expect(res.body.infoPublica).to.include({ envios: "CABA", formasPago: "", horarioAtencion: "" });
      expect(JSON.stringify(res.body)).to.not.include("interno");
    });
  });

  describe("PUT /api/configuracion (bot)", () => {
    it("arma un $set parcial: prender un canal no toca los demás ni los textos", async () => {
      const update = sandbox.stub(configuracionService, "update").resolves(CONFIG);
      const res = await request(app).put("/api/configuracion").send({ botActivoPorCanal: { whatsapp: true } });
      expect(res.status).to.equal(200);
      expect(update.firstCall.args[0]).to.deep.equal({ "botActivoPorCanal.whatsapp": true });
    });

    it("guarda textos y FAQ (descartando las preguntas vacías) junto con otros campos", async () => {
      const update = sandbox.stub(configuracionService, "update").resolves(CONFIG);
      const res = await request(app).put("/api/configuracion").send({
        perfilNegocio: "p",
        infoPublica: {
          envios: "CABA $8.000",
          garantia: "6 meses",
          faq: [{ pregunta: "¿Hacen envíos?", respuesta: "Sí" }, { pregunta: "", respuesta: "" }],
        },
      });
      expect(res.status).to.equal(200);
      expect(update.firstCall.args[0]).to.deep.equal({
        perfilNegocio: "p",
        "infoPublica.envios": "CABA $8.000",
        "infoPublica.garantia": "6 meses",
        "infoPublica.faq": [{ pregunta: "¿Hacen envíos?", respuesta: "Sí" }],
      });
    });

    const invalidos = [
      ["texto demasiado largo", { infoPublica: { envios: "x".repeat(2001) } }, /hasta 2000/],
      ["sección desconocida", { infoPublica: { precios: "x" } }, /campo no permitido \(precios\)/],
      ["FAQ que no es lista", { infoPublica: { faq: "x" } }, /lista de hasta 30/],
      ["más de 30 preguntas", { infoPublica: { faq: Array.from({ length: 31 }, () => ({ pregunta: "p", respuesta: "r" })) } }, /lista de hasta 30/],
      ["pregunta larga", { infoPublica: { faq: [{ pregunta: "x".repeat(201), respuesta: "r" }] } }, /hasta 200/],
      ["campo extra en FAQ", { infoPublica: { faq: [{ pregunta: "p", respuesta: "r", orden: 1 }] } }, /no permitido \(orden\)/],
      ["botActivo no booleano", { botActivo: "true" }, /botActivo debe ser true o false/],
      ["canal no booleano", { botActivoPorCanal: { whatsapp: 1 } }, /WhatsApp debe ser true o false/],
      ["canal desconocido", { botActivoPorCanal: { telegram: true } }, /no permitido \(telegram\)/],
    ];
    for (const [caso, body, msg] of invalidos) {
      it(`400 por ${caso}`, async () => {
        const update = sandbox.stub(configuracionService, "update");
        const res = await request(app).put("/api/configuracion").send(body);
        expect(res.status).to.equal(400);
        expect(res.body.mensaje).to.match(msg);
        expect(update.called).to.equal(false);
      });
    }
  });
});
