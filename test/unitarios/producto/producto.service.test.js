import { ProductoService } from "../../../src/services/producto.service.js";
import { expect } from "chai";
import sinon from "sinon";

describe("ProductoService", () => {
  let daoMock;
  let service;

  beforeEach(() => {
    daoMock = {
      create: sinon.stub(),
      getAll: sinon.stub(),
      getById: sinon.stub(),
      getByCatalogo: sinon.stub(),
      getByModelo: sinon.stub(),
      update: sinon.stub(),
      delete: sinon.stub(),
      getByPlanilla: sinon.stub().resolves(null)
    };
    service = new ProductoService(daoMock);
  });

  afterEach(() => {
    sinon.restore();
  });

  it("debe crear un producto", async () => {
    const data = { nombre: "Tornillo" };
    daoMock.create.resolves({ _id: "1", ...data });
    const result = await service.createProducto(data);
    expect(result).to.deep.equal({ _id: "1", ...data, precioActual: 0 });
    expect(daoMock.create.calledOnceWith(data)).to.be.true;
  });

  it("debe obtener todos los productos", async () => {
    const productos = [{ _id: "1" }, { _id: "2" }];
    daoMock.getAll.resolves(productos);
    const result = await service.getAllProductos();
    expect(result).to.deep.equal([
      { _id: "1", precioActual: 0 },
      { _id: "2", precioActual: 0 },
    ]);
    expect(daoMock.getAll.calledOnce).to.be.true;
  });

  it("debe obtener producto por id", async () => {
    daoMock.getById.resolves({ _id: "1", nombre: "Tornillo" });
    const result = await service.getProductoById("1");
    expect(result).to.deep.equal({ _id: "1", nombre: "Tornillo", precioActual: 0 });
    expect(daoMock.getById.calledOnceWith("1")).to.be.true;
  });

  it("debe obtener productos por catálogo", async () => {
    const catalogo = "herramientas";
    const productos = [{ _id: "1", catalogo }];
    daoMock.getByCatalogo.resolves(productos);
    const result = await service.getProductByCatalogo(catalogo);
    expect(result).to.deep.equal([{ _id: "1", catalogo, precioActual: 0 }]);
    expect(daoMock.getByCatalogo.calledOnceWith(catalogo)).to.be.true;
  });

  it("debe obtener productos por modelo", async () => {
    const modelo = "industrial";
    const productos = [{ _id: "1", modelo }];
    daoMock.getByModelo.resolves(productos);
    const result = await service.getProductByModelo(modelo);
    expect(result).to.deep.equal([{ _id: "1", modelo, precioActual: 0 }]);
    expect(daoMock.getByModelo.calledOnceWith(modelo)).to.be.true;
  });

  it("debe actualizar producto", async () => {
    const updateData = { nombre: "Tornillo grande" };
    daoMock.update.resolves({ _id: "1", ...updateData });
    const result = await service.updateProducto("1", updateData);
    expect(result).to.deep.equal({ _id: "1", ...updateData, precioActual: 0 });
    expect(daoMock.update.calledOnceWith("1", updateData)).to.be.true;
  });

  it("debe eliminar producto", async () => {
    daoMock.delete.resolves(true);
    const result = await service.deleteProducto("1");
    expect(result).to.be.true;
    expect(daoMock.delete.calledOnceWith("1")).to.be.true;
  });

  describe("plantilla única por producto", () => {
    const P = "507f1f77bcf86cd799439099";

    it("update con una plantilla libre guarda", async () => {
      daoMock.update.resolves({ _id: "1", planillaCosto: null });
      await service.updateProducto("1", { planillaCosto: P });
      expect(daoMock.getByPlanilla.calledOnceWith(P)).to.be.true;
      expect(daoMock.update.calledOnce).to.be.true;
    });

    it("update con la plantilla que ya tiene el mismo producto guarda", async () => {
      daoMock.getByPlanilla.resolves({ _id: "1", nombre: "Mesa" });
      daoMock.update.resolves({ _id: "1" });
      await service.updateProducto("1", { planillaCosto: P });
      expect(daoMock.update.calledOnce).to.be.true;
    });

    it("update con la plantilla de otro producto: 409 con su nombre y no guarda", async () => {
      daoMock.getByPlanilla.resolves({ _id: "2", nombre: "Portón" });
      const err = await service.updateProducto("1", { planillaCosto: P }).catch((e) => e);
      expect(err.status).to.equal(409);
      expect(err.message).to.match(/asignada al producto "Portón"/);
      expect(daoMock.update.called).to.be.false;
    });

    it("create con la plantilla de otro producto: 409", async () => {
      daoMock.getByPlanilla.resolves({ _id: "2", nombre: "Portón" });
      const err = await service.createProducto({ nombre: "Reja", planillaCosto: P }).catch((e) => e);
      expect(err.status).to.equal(409);
      expect(daoMock.create.called).to.be.false;
    });

    it("sin plantilla o desvinculando (null) no consulta", async () => {
      daoMock.update.resolves({ _id: "1" });
      await service.updateProducto("1", { planillaCosto: null });
      await service.updateProducto("1", { nombre: "Mesa" });
      expect(daoMock.getByPlanilla.called).to.be.false;
    });

    it("si el índice rechaza por carrera (E11000) responde 409", async () => {
      daoMock.update.rejects(Object.assign(new Error("E11000"), { code: 11000, keyPattern: { planillaCosto: 1 } }));
      const err = await service.updateProducto("1", { planillaCosto: P }).catch((e) => e);
      expect(err.status).to.equal(409);
    });

    it("otros errores de la base se propagan igual", async () => {
      const original = new Error("se cayó la base");
      daoMock.update.rejects(original);
      const err = await service.updateProducto("1", { planillaCosto: P }).catch((e) => e);
      expect(err).to.equal(original);
    });
  });

  describe("stock y variantes", () => {
    it("crear con variantes: el stock es la suma", async () => {
      daoMock.create.callsFake(async (d) => ({ _id: "1", ...d }));
      await service.createProducto({ nombre: "Kiri", stock: "9", variantes: JSON.stringify([{ nombre: "Negra", stock: 2 }, { nombre: "Blanca", stock: 1 }]) });
      const guardado = daoMock.create.firstCall.args[0];
      expect(guardado.stock).to.equal(3);
      expect(guardado.variantes).to.deep.equal([{ nombre: "Negra", stock: 2 }, { nombre: "Blanca", stock: 1 }]);
    });

    it("editar no cambia el stock (se ajusta aparte)", async () => {
      daoMock.update.resolves({ _id: "1", nombre: "Mesa" });
      await service.updateProducto("1", { nombre: "Mesa", stock: "7" });
      expect(daoMock.update.firstCall.args[1]).to.deep.equal({ nombre: "Mesa" });
    });

    it("editar variantes: no guarda nada si se quita una variante con stock", async () => {
      daoMock.getById.resolves({ _id: "1", stock: 2, variantes: [{ _id: "v1", nombre: "Negra", stock: 2 }] });
      const err = await service.updateProducto("1", { nombre: "Mesa", variantes: "[]" }).catch((e) => e);
      expect(err.status).to.equal(400);
      expect(daoMock.update.called).to.equal(false);
    });
  });
});
