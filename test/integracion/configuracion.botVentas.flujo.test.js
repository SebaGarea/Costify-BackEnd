import { expect } from "chai";
import request from "supertest";
import mongoose from "mongoose";
import { ConfiguracionModel } from "../../src/dao/models/ConfiguracionSchema.js";

const { default: app } = await import("../../src/app.js");

// Flujo real (HTTP → validación → servicio → Mongo) con un Mongo LOCAL y una base propia que se borra.
// Si no hay Mongo, se saltea. Nunca toma la URI del .env: solo localhost o TEST_MONGO_URI puesta a mano.
const URI = process.env.TEST_MONGO_URI || "mongodb://127.0.0.1:27017";
const DB = "costify_test_flujo_bot_ventas";

describe("Integración (Mongo real) - bot de ventas en Configuración", function () {
  this.timeout(15000);
  let conectado = false;

  before(async function () {
    globalThis.__setAuthHandler((req, _res, next) => {
      req.user = { _id: "u1", role: "admin" };
      next();
    });
    if (mongoose.connection.readyState !== 0) return this.skip();
    try {
      await mongoose.connect(URI, { dbName: DB, serverSelectionTimeoutMS: 1500 });
    } catch {
      return this.skip();
    }
    conectado = true;
    await mongoose.connection.db.dropDatabase();
    // Documento "viejo": sin los campos del bot.
    await ConfiguracionModel.collection.insertOne({ precioPinturaM2: 15000, perfilNegocio: "Interno: márgenes del 40%" });
  });

  after(async () => {
    globalThis.__resetAuthHandler();
    if (!conectado) return;
    await mongoose.connection.db.dropDatabase();
    await mongoose.disconnect();
  });

  it("un documento viejo se lee con el bot apagado y la info vacía", async () => {
    const res = await request(app).get("/api/configuracion/info-publica");
    expect(res.status).to.equal(200);
    expect(res.body.botActivo).to.equal(false);
    expect(res.body.botActivoPorCanal).to.deep.equal({ instagram: false, messenger: false, whatsapp: false });
    expect(res.body.infoPublica.faq).to.deep.equal([]);
  });

  it("guardar textos y después prender canales no pisa nada", async () => {
    const textos = await request(app).put("/api/configuracion").send({
      infoPublica: { envios: "CABA $8.000", faq: [{ pregunta: "¿Hacen envíos?", respuesta: "Sí, a todo el país" }] },
    });
    expect(textos.status).to.equal(200);

    expect((await request(app).put("/api/configuracion").send({ botActivo: true })).status).to.equal(200);
    expect((await request(app).put("/api/configuracion").send({ botActivoPorCanal: { whatsapp: true } })).status).to.equal(200);
    expect((await request(app).put("/api/configuracion").send({ infoPublica: { garantia: "6 meses" } })).status).to.equal(200);

    const res = await request(app).get("/api/configuracion/info-publica");
    expect(res.body).to.deep.equal({
      infoPublica: {
        envios: "CABA $8.000", formasPago: "", sena: "", retiro: "", garantia: "6 meses", horarioAtencion: "",
        faq: [{ pregunta: "¿Hacen envíos?", respuesta: "Sí, a todo el país" }],
      },
      botActivo: true,
      botActivoPorCanal: { instagram: false, messenger: false, whatsapp: true },
    });
    expect(JSON.stringify(res.body)).to.not.include("márgenes");

    // perfilNegocio sigue intacto
    const doc = await ConfiguracionModel.collection.findOne({});
    expect(doc.perfilNegocio).to.equal("Interno: márgenes del 40%");
  });
});
