import { expect } from "chai";
import request from "supertest";
import sinon from "sinon";
import { productoService } from "../../src/services/producto.service.js";

const { default: app } = await import("../../src/app.js");

const setAuthHandler = globalThis.__setAuthHandler;
const resetAuthHandler = globalThis.__resetAuthHandler;

describe("Integración - Productos API", () => {
  let sandbox;

  beforeEach(() => {
    sandbox = sinon.createSandbox();
    resetAuthHandler();
  });

  afterEach(() => {
    sandbox.restore();
    resetAuthHandler();
  });

  it("GET /api/productos responde 200 con datos", async () => {
    const productosMock = [
      { _id: "507f1f77bcf86cd799439030", nombre: "Silla", catalogo: "hogar" },
    ];
    sandbox.stub(productoService, "getAllProductos").resolves(productosMock);

    const res = await request(app).get("/api/productos");

    expect(res.status).to.equal(200);
    expect(res.body).to.deep.equal(productosMock);
  });

  it("POST /api/productos responde 401 si falta autenticación", async () => {
    setAuthHandler((req, res, _next) =>
      res.status(401).json({ mensaje: "No autenticado" })
    );

    const res = await request(app).post("/api/productos").send({
      nombre: "Mesa",
      catalogo: "hogar",
      modelo: "m-123",
      precio: 100,
    });

    expect(res.status).to.equal(401);
    expect(res.body.mensaje).to.equal("No autenticado");
  });

  it("DELETE /api/productos/:id responde 403 si el rol es insuficiente", async () => {
    setAuthHandler((req, res, _next) =>
      res.status(403).json({ mensaje: "Sin permisos" })
    );

    const res = await request(app).delete(
      "/api/productos/507f1f77bcf86cd799439032"
    );

    expect(res.status).to.equal(403);
    expect(res.body.mensaje).to.equal("Sin permisos");
  });

  it("GET /api/productos responde 404 si no hay productos", async () => {
    sandbox.stub(productoService, "getAllProductos").resolves(null);

    const res = await request(app).get("/api/productos");

    expect(res.status).to.equal(404);
    expect(res.body.mensaje).to.equal("No se encontraron productos");
  });

  it("POST /api/productos crea un producto", async () => {
    const payload = {
      nombre: "Mesa",
      catalogo: "hogar",
      modelo: "m-123",
      precio: 199.99,
    };
    const created = { _id: "507f1f77bcf86cd799439031", ...payload };
    sandbox.stub(productoService, "createProducto").resolves(created);

    const res = await request(app).post("/api/productos").send(payload);

    expect(res.status).to.equal(201);
    expect(res.body).to.deep.equal(created);
  });

  it("POST /api/productos responde 400 ante validaciones fallidas", async () => {
    const res = await request(app).post("/api/productos").send({});

    expect(res.status).to.equal(400);
    expect(res.body.errores[0].msg).to.exist;
  });

  describe("formulario multipart (como lo manda el front)", () => {
    it("POST valida los campos del multipart y crea el producto", async () => {
      const create = sandbox.stub(productoService, "createProducto").resolves({ _id: "507f1f77bcf86cd799439031" });

      const res = await request(app)
        .post("/api/productos")
        .field("nombre", "Mesa")
        .field("catalogo", "hogar")
        .field("modelo", "m-123")
        .field("precio", "199.99");

      expect(res.status).to.equal(201);
      expect(create.firstCall.args[0]).to.include({ nombre: "Mesa", catalogo: "hogar", modelo: "m-123", precio: "199.99" });
    });

    it("POST multipart sin nombre responde 400 de validación", async () => {
      const create = sandbox.stub(productoService, "createProducto");

      const res = await request(app)
        .post("/api/productos")
        .field("catalogo", "hogar")
        .field("modelo", "m-123")
        .field("precio", "10");

      expect(res.status).to.equal(400);
      expect(res.body.errores.map((e) => e.path)).to.deep.equal(["nombre"]);
      expect(create.called).to.equal(false);
    });

    it("PUT multipart con precio negativo responde 400", async () => {
      const update = sandbox.stub(productoService, "updateProducto");

      const res = await request(app)
        .put("/api/productos/507f1f77bcf86cd799439032")
        .field("precio", "-5");

      expect(res.status).to.equal(400);
      expect(res.body.errores[0].path).to.equal("precio");
      expect(update.called).to.equal(false);
    });

    it("POST sin plantilla (planillaCosto vacío) crea el producto sin ese campo", async () => {
      const create = sandbox.stub(productoService, "createProducto").resolves({ _id: "507f1f77bcf86cd799439031" });

      const res = await request(app)
        .post("/api/productos")
        .field("nombre", "Mesa")
        .field("catalogo", "hogar")
        .field("modelo", "m-123")
        .field("precio", "10")
        .field("planillaCosto", "");

      expect(res.status).to.equal(201);
      expect(create.firstCall.args[0]).to.not.have.property("planillaCosto");
    });

    it("PUT con planillaCosto vacío desvincula la plantilla (null) y con un id inválido responde 400", async () => {
      sandbox.stub(productoService, "getProductoById").resolves({ _id: "507f1f77bcf86cd799439032", imagenesPublicIds: [] });
      const update = sandbox.stub(productoService, "updateProducto").resolves({ _id: "507f1f77bcf86cd799439032" });

      const ok = await request(app).put("/api/productos/507f1f77bcf86cd799439032").field("nombre", "Mesa").field("planillaCosto", "");
      expect(ok.status).to.equal(200);
      expect(update.firstCall.args[1]).to.include({ nombre: "Mesa", planillaCosto: null });

      const mal = await request(app).put("/api/productos/507f1f77bcf86cd799439032").field("planillaCosto", "abc");
      expect(mal.status).to.equal(400);
      expect(mal.body.errores[0].path).to.equal("planillaCosto");
    });

    it("POST con un archivo que no es imagen responde 400 sin llegar al servicio", async () => {
      const create = sandbox.stub(productoService, "createProducto");

      const res = await request(app)
        .post("/api/productos")
        .field("nombre", "Mesa")
        .attach("imagenes", Buffer.from("%PDF"), { filename: "plano.pdf", contentType: "application/pdf" });

      expect(res.status).to.equal(400);
      expect(res.body.mensaje).to.match(/no es una imagen válida/);
      expect(create.called).to.equal(false);
    });
  });

  it("GET /api/productos/:id retorna 400 si el id es inválido", async () => {
    const res = await request(app).get("/api/productos/invalid-id");

    expect(res.status).to.equal(400);
    expect(res.body.errores[0].msg).to.equal("ID inválido");
  });

  it("PUT /api/productos/:id actualiza exitosamente", async () => {
    const updated = { _id: "507f1f77bcf86cd799439032", nombre: "Mesa" };
    sandbox
      .stub(productoService, "getProductoById")
      .resolves({ _id: "507f1f77bcf86cd799439032", imagenesPublicIds: [] });
    sandbox.stub(productoService, "updateProducto").resolves(updated);

    const res = await request(app)
      .put("/api/productos/507f1f77bcf86cd799439032")
      .send({ nombre: "Mesa" });

    expect(res.status).to.equal(200);
    expect(res.body).to.deep.equal(updated);
  });

  it("PUT /api/productos/:id responde 400 si no se actualiza", async () => {
    sandbox
      .stub(productoService, "getProductoById")
      .resolves({ _id: "507f1f77bcf86cd799439032", imagenesPublicIds: [] });
    sandbox.stub(productoService, "updateProducto").resolves(null);

    const res = await request(app)
      .put("/api/productos/507f1f77bcf86cd799439032")
      .send({ nombre: "Mesa" });

    expect(res.status).to.equal(400);
    expect(res.body.mensaje).to.equal("No se pudo actualizar el producto");
  });

  it("POST /api/productos responde 500 si el servicio lanza error", async () => {
    const payload = {
      nombre: "Mesa",
      catalogo: "hogar",
      modelo: "m-123",
      precio: 199.99,
    };
    const error = new Error("Fallo en DAO");
    sandbox.stub(productoService, "createProducto").rejects(error);

    const res = await request(app).post("/api/productos").send(payload);

    expect(res.status).to.equal(500);
    expect(res.body.mensaje).to.equal("Fallo en DAO");
  });

  it("DELETE /api/productos/:id elimina exitosamente", async () => {
    const producto = { _id: "507f1f77bcf86cd799439032", imagenes: [] };
    sandbox.stub(productoService, "getProductoById").resolves(producto);
    sandbox.stub(productoService, "deleteProducto").resolves(producto);

    const res = await request(app).delete(
      "/api/productos/507f1f77bcf86cd799439032"
    );

    expect(res.status).to.equal(200);
    expect(res.body.mensaje).to.equal("Producto eliminado");
  });

  it("DELETE /api/productos/:id responde 404 si no existe", async () => {
    sandbox.stub(productoService, "getProductoById").resolves(null);

    const res = await request(app).delete(
      "/api/productos/507f1f77bcf86cd799439032"
    );

    expect(res.status).to.equal(404);
    expect(res.body.mensaje).to.equal("Producto no encontrado");
  });
});
