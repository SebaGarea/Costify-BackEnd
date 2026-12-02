import { expect } from "chai";
import mongoose from "mongoose";
import { ProductoModel } from "../../src/dao/models/index.js";
import { crearHerramientasPublicas } from "../../src/services/herramientasPublicas.service.js";
import { CAMPOS_PRODUCTO_PUBLICO } from "../../src/dtos/productoPublico.dto.js";

// Herramientas del bot contra un Mongo LOCAL real (el regex lo evalúa Mongo, no JS).
// Base propia que se borra. Si no hay Mongo, se saltea. Nunca toma la URI del .env.
const URI = process.env.TEST_MONGO_URI || "mongodb://127.0.0.1:27017";
const DB = "costify_test_flujo_bot_herramientas";

describe("Integración (Mongo real) - herramientas públicas del bot", function () {
  this.timeout(15000);
  let conectado = false;
  let h;
  const ids = {};

  before(async function () {
    if (mongoose.connection.readyState !== 0) return this.skip();
    try {
      await mongoose.connect(URI, { dbName: DB, serverSelectionTimeoutMS: 1500 });
    } catch {
      return this.skip();
    }
    conectado = true;
    await mongoose.connection.db.dropDatabase();

    const plantilla = (
      await mongoose.connection.db.collection("plantillacostos").insertOne({ nombre: "Secreta", items: [], costoTotal: 77777, ganancia: 22222 })
    ).insertedId;
    const base = { catalogo: "mesas", modelo: "ratona", precio: 100000 };
    const crear = async (clave, datos) => {
      ids[clave] = (await ProductoModel.create({ ...base, ...datos }))._id.toString();
    };
    await crear("paraiso", { nombre: "Mesa Ratona", variante: "Paraíso", stock: 2, planillaCosto: plantilla });
    await crear("pino", { nombre: "Mesa Ratona", variante: "pino", stock: 0, diasFabricacion: 12 });
    await crear("oculta", { nombre: "Mesa Ratona", variante: "roble", visibleEnBot: false });
    await crear("inactiva", { nombre: "Mesa Ratona", variante: "cedro", activo: false });
    await crear("silla", { nombre: "Silla Nórdica", catalogo: "sillas", modelo: "nordica", precio: 40000 });
    await crear("raro", { nombre: "Banco (a.*b)", catalogo: "bancos", modelo: "banco", precio: 1 });
    // Documento viejo, sin activo ni visibleEnBot: cuenta como visible.
    await ProductoModel.collection.insertOne({ nombre: "Sillón viejo", catalogo: "sillones", modelo: "sillon", precio: 90000 });

    h = crearHerramientasPublicas({ getInfoPublica: async () => ({ infoPublica: { faq: [] } }) });
  });

  after(async () => {
    if (!conectado) return;
    await mongoose.connection.db.dropDatabase();
    await mongoose.disconnect();
  });

  const buscar = async (texto) => (await h.executeTool("buscarProductos", { texto })).productos ?? [];

  it("busca sin importar tildes ni mayúsculas, solo activos y visibles", async () => {
    const r = await buscar("mesa paraiso");
    expect(r.map((p) => p.id)).to.deep.equal([ids.paraiso]);

    const todas = await buscar("MESAS ratonas");
    expect(todas.map((p) => p.id)).to.have.members([ids.paraiso, ids.pino]); // ni la oculta ni la inactiva
  });

  it("plurales y palabras vacías: \"¿tenés sillones?\" encuentra el sillón viejo", async () => {
    const r = await buscar("¿tenés sillones?");
    expect(r.map((p) => p.nombre)).to.deep.equal(["Sillón viejo"]);
    expect((await buscar("sillas nordicas"))[0].nombre).to.equal("Silla Nórdica");
  });

  it("los caracteres de regex se buscan literales", async () => {
    expect(await buscar(".*")).to.deep.equal([]);
    expect((await buscar("a.*b")).map((p) => p.id)).to.deep.equal([ids.raro]);
  });

  it("verProducto: detalle público con las otras variantes visibles, sin costos", async () => {
    const r = await h.executeTool("verProducto", { id: ids.paraiso });

    expect(r.encontrado).to.equal(true);
    expect(r.producto).to.have.all.keys(...CAMPOS_PRODUCTO_PUBLICO);
    expect(r.producto).to.include({ variante: "paraíso", precio: 100000, hayStock: true, disponibilidad: "En stock, se despacha en 2 días." });
    expect(r.otrasVariantes).to.deep.equal([
      { id: ids.pino, variante: "pino", precio: 100000, disponibilidad: "Sin stock por ahora: se fabrica a pedido en 12 días." },
    ]);
    expect(JSON.stringify(r)).to.not.match(/77777|22222|costo|ganancia|Secreta/);
  });

  it("verProducto no muestra productos ocultos o inactivos", async () => {
    expect(await h.executeTool("verProducto", { id: ids.oculta })).to.deep.equal({ encontrado: false });
    expect(await h.executeTool("verProducto", { id: ids.inactiva })).to.deep.equal({ encontrado: false });
  });
});
