import { expect } from 'chai';
import sinon from 'sinon';
import { toolDeclarations, getToolDeclarations, executeTool } from '../../../src/services/herramientas.service.js';
import { cajaService } from '../../../src/services/caja.service.js';
import { reglaCaja } from '../../../src/controllers/chat.controller.js';

const TIPOS_JSON_SCHEMA = ['object', 'string', 'number', 'integer', 'boolean', 'array'];

const recorrerTipos = (schema, visitar) => {
  visitar(schema);
  for (const p of Object.values(schema.properties || {})) recorrerTipos(p, visitar);
};

describe('herramientas.service: declaraciones para Claude', () => {
  afterEach(() => sinon.restore());

  const propias = toolDeclarations.filter((t) => !t.type);

  it('las herramientas propias usan input_schema en JSON Schema (tipos en minúscula)', () => {
    expect(propias.length).to.be.greaterThan(0);
    for (const tool of propias) {
      expect(tool, tool.name).to.include.keys('name', 'description', 'input_schema');
      expect(tool, tool.name).to.not.have.property('parameters');
      expect(tool.input_schema.type, tool.name).to.equal('object');
      recorrerTipos(tool.input_schema, (s) => expect(TIPOS_JSON_SCHEMA, tool.name).to.include(s.type));
      // La API de Claude rechaza (400) nombres de parámetros fuera de este patrón (ej: "seña").
      for (const key of Object.keys(tool.input_schema.properties || {})) {
        expect(key, `${tool.name}.${key}`).to.match(/^[a-zA-Z0-9_.-]{1,64}$/);
      }
      for (const req of tool.input_schema.required || []) {
        expect(tool.input_schema.properties, `${tool.name}.${req}`).to.have.property(req);
      }
    }
  });

  it('incluye la búsqueda web nativa (web_search_20250305, max_uses 3) y ya no buscarWeb', () => {
    const web = toolDeclarations.filter((t) => t.type);
    expect(web).to.deep.equal([{ type: 'web_search_20250305', name: 'web_search', max_uses: 3 }]);
    expect(toolDeclarations.map((t) => t.name)).to.not.include('buscarWeb');
  });

  it('tiene enum en los parámetros con valores fijos', () => {
    const prop = (tool, p) => toolDeclarations.find((t) => t.name === tool).input_schema.properties[p];
    expect(prop('crearTarea', 'prioridad').enum).to.deep.equal(['alta', 'media', 'baja']);
    expect(prop('editarTarea', 'prioridad').enum).to.deep.equal(['alta', 'media', 'baja']);
    expect(prop('crearVenta', 'medio').enum).to.deep.equal(['instagram', 'mercado_libre', 'whatsapp', 'nube', 'otro']);
    expect(prop('agregarListaCompra', 'seccion').enum).to.deep.equal(['herreria', 'carpinteria', 'pintura', 'otros']);
    expect(prop('registrarMovimiento', 'tipo').enum).to.deep.equal(['egreso', 'ingreso']);
  });

  it('getToolDeclarations agrega enum de cuentas y categorías de la Caja sin tocar las estáticas', async () => {
    sinon.stub(cajaService, 'listarCuentas').resolves({ cuentas: [{ nombre: 'Efectivo' }, { nombre: 'Mercado Pago' }] });
    sinon.stub(cajaService, 'listarCategorias').resolves([
      { nombre: 'Materiales', tipo: 'egreso' },
      { nombre: 'Otros ingresos', tipo: 'ingreso' },
      { nombre: 'Materiales', tipo: 'egreso' },
    ]);

    const tools = await getToolDeclarations();
    const props = tools.find((t) => t.name === 'registrarMovimiento').input_schema.properties;

    expect(props.cuenta.enum).to.deep.equal(['Efectivo', 'Mercado Pago']);
    expect(props.categoria.enum).to.deep.equal(['Materiales', 'Otros ingresos']);
    expect(props.tipo.enum).to.deep.equal(['egreso', 'ingreso']);
    const estatica = toolDeclarations.find((t) => t.name === 'registrarMovimiento').input_schema.properties;
    expect(estatica.cuenta).to.not.have.property('enum');
    expect(tools).to.have.length(toolDeclarations.length);
  });

  it('crearVenta guarda la seña que llega como "sena"', async () => {
    const { ProductoModel } = await import('../../../src/dao/models/index.js');
    const { ventasService } = await import('../../../src/services/ventas.service.js');
    sinon.stub(ProductoModel, 'findOne').returns({ lean: async () => null });
    const crear = sinon.stub(ventasService, 'createVenta').resolves({ _id: 'v1', cliente: 'Ana', valorTotal: 1000, restan: 700 });

    await executeTool('crearVenta', { cliente: 'Ana', precio: 1000, sena: 300 }, { userId: 'u1' });

    expect(crear.firstCall.args[0].seña).to.equal(300);
  });

  describe('Mercado Pago (cuentas que se importan solas)', () => {
    const cuentas = (mpIntegracion) => ({
      cuentas: [
        { _id: 'c1', nombre: 'Efectivo', esDigital: false, integracion: null },
        { _id: 'c2', nombre: 'Mercado Pago', esDigital: true, integracion: mpIntegracion },
        { _id: 'c3', nombre: 'Cuenta secundaria', esDigital: true, integracion: null },
      ],
    });
    const enumCuenta = async () =>
      (await getToolDeclarations()).find((t) => t.name === 'registrarMovimiento').input_schema.properties.cuenta.enum;

    it('con sincronización activa, saca Mercado Pago del enum de cuenta', async () => {
      sinon.stub(cajaService, 'listarCuentas').resolves(cuentas('mercadopago'));
      sinon.stub(cajaService, 'listarCategorias').resolves([]);
      expect(await enumCuenta()).to.deep.equal(['Efectivo', 'Cuenta secundaria']);
    });

    it('con sincronización pausada (cuenta manual), Mercado Pago sigue en el enum', async () => {
      sinon.stub(cajaService, 'listarCuentas').resolves(cuentas(null));
      sinon.stub(cajaService, 'listarCategorias').resolves([]);
      expect(await enumCuenta()).to.deep.equal(['Efectivo', 'Mercado Pago', 'Cuenta secundaria']);
    });

    it('registrarMovimiento rechaza cargar a mano en una cuenta que se importa sola', async () => {
      sinon.stub(cajaService, 'listarCuentas').resolves(cuentas('mercadopago'));
      const crear = sinon.stub(cajaService, 'crearMovimiento');

      const r = await executeTool('registrarMovimiento', { tipo: 'egreso', monto: 1000, cuenta: 'Mercado Pago' }, { userId: 'u1' });

      expect(r.error).to.match(/se importan solos/);
      expect(crear.called).to.equal(false);
    });

    it('el prompt explica que Mercado Pago se importa solo solo cuando la sincronización está activa', () => {
      const activa = reglaCaja(true);
      expect(activa).to.match(/se importan automáticamente/);
      expect(activa).to.match(/registrarMovimiento es solo para Efectivo/);
      expect(activa).to.match(/explicale que se importa solo/);

      const pausada = reglaCaja(false);
      expect(pausada).to.not.match(/se importan automáticamente/);
      expect(pausada).to.match(/Efectivo o Mercado Pago/);
    });
  });

  it('getToolDeclarations devuelve las estáticas si la base falla', async () => {
    sinon.stub(cajaService, 'listarCuentas').rejects(new Error('sin base'));
    sinon.stub(cajaService, 'listarCategorias').resolves([]);
    expect(await getToolDeclarations()).to.equal(toolDeclarations);
  });
});
