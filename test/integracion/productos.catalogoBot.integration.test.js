import { expect } from "chai";
import request from "supertest";
import sinon from "sinon";
import { catalogoBotService } from "../../src/services/catalogoBot.service.js";
import { productoService } from "../../src/services/producto.service.js";

const { default: app } = await import("../../src/app.js");

const ID = "64b000000000000000000001";

describe("Integración - Catálogo del bot", () => {
  let sandbox;
  beforeEach(() => {
    sandbox = sinon.createSandbox();
    globalThis.__resetAuthHandler();
  });
  afterEach(() => {
    sandbox.restore();
    globalThis.__resetAuthHandler();
  });

  it("GET /api/productos/bot/catalogo devuelve el resumen y los productos", async () => {
    const catalogo = { resumen: { total: 1, listos: 1, incompletos: 0, ocultos: 0 }, productos: [{ _id: ID, estado: "listo" }] };
    sandbox.stub(catalogoBotService, "getCatalogo").resolves(catalogo);

    const res = await request(app).get("/api/productos/bot/catalogo");

    expect(res.status).to.equal(200);
    expect(res.body).to.deep.equal(catalogo);
  });

  it("requiere estar logueado", async () => {
    globalThis.__setAuthHandler((_req, res) => res.status(401).json({ mensaje: "No autenticado" }));
    const res = await request(app).get("/api/productos/bot/catalogo");
    expect(res.status).to.equal(401);
  });

  it("no la confunde con GET /api/productos/:id", async () => {
    const getById = sandbox.stub(productoService, "getProductoById");
    sandbox.stub(catalogoBotService, "getCatalogo").resolves({ resumen: {}, productos: [] });
    await request(app).get("/api/productos/bot/catalogo");
    expect(getById.called).to.equal(false);
  });

  it("PUT solo con los campos del bot (JSON, como lo manda el catálogo) actualiza sin tocar el resto", async () => {
    sandbox.stub(productoService, "getProductoById").resolves({ _id: ID, nombre: "Mesa" });
    const update = sandbox.stub(productoService, "updateProducto").resolves({ _id: ID });

    const res = await request(app).put(`/api/productos/${ID}`).send({
      visibleEnBot: true,
      descripcionBot: "Mesa de hierro",
      variante: "paraiso",
      diasEntregaConStock: 3,
      diasFabricacion: "",
    });

    expect(res.status).to.equal(200);
    expect(update.firstCall.args[1]).to.deep.equal({
      visibleEnBot: true,
      descripcionBot: "Mesa de hierro",
      variante: "paraiso",
      diasEntregaConStock: 3,
      diasFabricacion: null, // vacío = borrar el dato
    });
  });
});
