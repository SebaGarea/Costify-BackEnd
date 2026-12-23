import { expect } from "chai";
import request from "supertest";
import sinon from "sinon";
import crypto from "node:crypto";
import { canalInstagram } from "../../src/services/canalInstagram.service.js";
import { conversacionesService } from "../../src/services/conversaciones.service.js";

const { default: app } = await import("../../src/app.js");

// Rutas del canal Instagram, sin Mongo: el procesamiento está stubbeado.
describe("Integración - webhook de Instagram y modo prueba", () => {
  const guardado = {};
  const ENV = ["META_APP_SECRET", "META_VERIFY_TOKEN"];

  beforeEach(() => {
    ENV.forEach((k) => (guardado[k] = process.env[k]));
    process.env.META_APP_SECRET = "app-secret-test";
    process.env.META_VERIFY_TOKEN = "verify-test";
  });
  afterEach(() => {
    sinon.restore();
    globalThis.__resetAuthHandler();
    ENV.forEach((k) => (guardado[k] === undefined ? delete process.env[k] : (process.env[k] = guardado[k])));
  });

  const PAYLOAD = {
    object: "instagram",
    entry: [{ id: "B", messaging: [{ sender: { id: "C1" }, recipient: { id: "B" }, message: { mid: "m1", text: "Hola" } }] }],
  };
  const firmar = (raw, secret = "app-secret-test") => "sha256=" + crypto.createHmac("sha256", secret).update(raw).digest("hex");

  it("GET verifica la suscripción con el verify token", async () => {
    const ok = await request(app)
      .get("/api/bot/instagram/webhook")
      .query({ "hub.mode": "subscribe", "hub.verify_token": "verify-test", "hub.challenge": "987" });
    expect(ok.status).to.equal(200);
    expect(ok.text).to.equal("987");

    const mal = await request(app)
      .get("/api/bot/instagram/webhook")
      .query({ "hub.mode": "subscribe", "hub.verify_token": "otro", "hub.challenge": "987" });
    expect(mal.status).to.equal(403);
  });

  it("POST con firma válida: 200 y procesa", async () => {
    const stub = sinon.stub(canalInstagram, "procesarWebhook").resolves([]);
    const raw = JSON.stringify(PAYLOAD);
    const res = await request(app)
      .post("/api/bot/instagram/webhook")
      .set("Content-Type", "application/json")
      .set("X-Hub-Signature-256", firmar(raw))
      .send(raw);
    expect(res.status).to.equal(200);
    expect(stub.calledOnce).to.equal(true);
    expect(stub.firstCall.args[0]).to.deep.equal(PAYLOAD);
  });

  it("POST con firma inválida o sin firma: 403 y no procesa", async () => {
    const stub = sinon.stub(canalInstagram, "procesarWebhook").resolves([]);
    const raw = JSON.stringify(PAYLOAD);
    const mala = await request(app)
      .post("/api/bot/instagram/webhook")
      .set("Content-Type", "application/json")
      .set("X-Hub-Signature-256", firmar(raw, "otro-secreto"))
      .send(raw);
    const sin = await request(app).post("/api/bot/instagram/webhook").send(PAYLOAD);
    expect(mala.status).to.equal(403);
    expect(sin.status).to.equal(403);
    expect(stub.called).to.equal(false);
  });

  it("POST sin META_APP_SECRET configurado: 403", async () => {
    delete process.env.META_APP_SECRET;
    const raw = JSON.stringify(PAYLOAD);
    const res = await request(app)
      .post("/api/bot/instagram/webhook")
      .set("Content-Type", "application/json")
      .set("X-Hub-Signature-256", firmar(raw))
      .send(raw);
    expect(res.status).to.equal(403);
  });

  it("modo prueba (admin): procesa forzando prueba y devuelve la decisión", async () => {
    const stub = sinon
      .stub(canalInstagram, "procesarEvento")
      .resolves({ decision: { accion: "responder", texto: "Sale $100" }, conversacionId: "c1" });
    sinon.stub(conversacionesService, "ultimosMensajes").resolves([{ rol: "cliente", texto: "¿Precio?", fecha: new Date() }]);
    const res = await request(app).post("/api/bot/instagram/prueba").send({ texto: "¿Precio?", clienteId: "seba" });
    expect(res.status).to.equal(200);
    expect(res.body.modoPrueba).to.equal(true);
    expect(res.body.clienteId).to.equal("prueba-seba");
    expect(res.body.decision.texto).to.equal("Sale $100");
    expect(stub.firstCall.args[1]).to.deep.equal({ forzarPrueba: true });
  });

  it("modo prueba: sin texto da 400 y un no admin da 403", async () => {
    expect((await request(app).post("/api/bot/instagram/prueba").send({})).status).to.equal(400);
    globalThis.__setAuthHandler((req, _res, next) => {
      req.user = { role: "user" };
      next();
    });
    expect((await request(app).post("/api/bot/instagram/prueba").send({ texto: "hola" })).status).to.equal(403);
    expect((await request(app).get("/api/bot/conversaciones")).status).to.equal(403);
  });

  it("eliminar conversación (admin): 200 con lo borrado, 404 si no existe y 400 con id inválido", async () => {
    const stub = sinon.stub(conversacionesService, "eliminar");
    stub.onFirstCall().resolves({ conversacion: { _id: "64b000000000000000000001" }, mensajesEliminados: 3 });
    stub.onSecondCall().resolves(null);

    const ok = await request(app).delete("/api/bot/conversaciones/64b000000000000000000001");
    expect(ok.status).to.equal(200);
    expect(ok.body).to.deep.equal({ eliminada: true, mensajesEliminados: 3 });
    expect(stub.firstCall.args[0]).to.equal("64b000000000000000000001");

    expect((await request(app).delete("/api/bot/conversaciones/64b000000000000000000002")).status).to.equal(404);
    expect((await request(app).delete("/api/bot/conversaciones/no-es-id")).status).to.equal(400);
    expect(stub.callCount).to.equal(2);
  });

  it("eliminar conversación: un no admin recibe 403 y no se borra nada", async () => {
    const stub = sinon.stub(conversacionesService, "eliminar").resolves(null);
    globalThis.__setAuthHandler((req, _res, next) => {
      req.user = { role: "user" };
      next();
    });
    const res = await request(app).delete("/api/bot/conversaciones/64b000000000000000000001");
    expect(res.status).to.equal(403);
    expect(stub.called).to.equal(false);
  });

  it("bandeja: id inválido da 400", async () => {
    const res = await request(app).get("/api/bot/conversaciones/no-es-id");
    expect(res.status).to.equal(400);
  });
});
