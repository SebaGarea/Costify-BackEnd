import { expect } from 'chai';
import sinon from 'sinon';
import {
  crearHerramientasPublicas,
  armarFiltroBusqueda,
  patronPalabra,
  escaparRegex,
  singular,
  DECLARACIONES_PUBLICAS,
  MAX_RESULTADOS_BUSQUEDA,
} from '../../../src/services/herramientasPublicas.service.js';
import { CAMPOS_PRODUCTO_PUBLICO } from '../../../src/dtos/productoPublico.dto.js';
import { toolDeclarations } from '../../../src/services/herramientas.service.js';

const ID = '64b000000000000000000001';
const producto = (extra = {}) => ({
  _id: ID,
  nombre: 'Mesa ratona',
  modelo: 'ratona',
  variante: 'paraiso',
  catalogo: 'mesas',
  precio: 100000,
  stock: 1,
  planillaCosto: { costoTotal: 70000, ganancia: 30000, items: [] },
  ...extra,
});

const INFO = {
  infoPublica: {
    envios: 'CABA $8.000', formasPago: 'Efectivo y transferencia', sena: '', retiro: '', garantia: '', horarioAtencion: 'Lun a vie 9 a 18',
    faq: [{ pregunta: '¿Hacen envíos?', respuesta: 'Sí' }],
  },
  botActivo: true,
  botActivoPorCanal: {},
};
const INFO_VACIA = { infoPublica: { envios: '', formasPago: '', sena: '', retiro: '', garantia: '', horarioAtencion: '', faq: [] } };

describe('herramientasPublicas.service (bot de ventas)', () => {
  let dao;
  beforeEach(() => {
    dao = { buscarPublicos: sinon.stub().resolves([]), getPublicoById: sinon.stub().resolves(null) };
  });

  describe('declaraciones', () => {
    it('son exactamente las 4 públicas y ninguna interna', () => {
      const nombres = DECLARACIONES_PUBLICAS.map((t) => t.name);
      expect(nombres).to.deep.equal(['buscarProductos', 'verProducto', 'infoNegocio', 'derivarAHumano']);
      const internas = toolDeclarations.map((t) => t.name);
      expect(nombres.filter((n) => internas.includes(n))).to.deep.equal([]);
      for (const t of DECLARACIONES_PUBLICAS) {
        expect(t.input_schema.type).to.equal('object');
        expect(t.description).to.be.a('string').and.not.empty;
      }
    });
  });

  describe('búsqueda', () => {
    it('escapa los caracteres especiales de regex', () => {
      expect(escaparRegex('a.*(b)')).to.equal('a\\.\\*\\(b\\)');
      const re = new RegExp(patronPalabra('.*'), 'i');
      expect(re.test('cualquier cosa')).to.equal(false);
      expect(re.test('.*')).to.equal(true);
    });

    it('ignora tildes y mayúsculas', () => {
      const re = new RegExp(patronPalabra('paraíso'), 'i');
      for (const t of ['paraiso', 'Paraíso', 'PARAISO', 'PARAÍSO']) expect(re.test(t), t).to.equal(true);
      expect(new RegExp(patronPalabra('Pino'), 'i').test('piño')).to.equal(true); // ñ ~ n
    });

    it('cada palabra tiene que estar en algún campo; descarta palabras vacías y limita a 5', () => {
      const filtro = armarFiltroBusqueda('¿Cuánto sale la mesa ratona de roble, con patas negras grandes y largas?');
      // quedan: mesa ratona roble pata negra (grandes y largas pasan el límite)
      expect(filtro.$and).to.have.length(5);
      const palabras = filtro.$and.map((c) => c.$or[0].nombre.source);
      expect(palabras).to.deep.equal(['m[eéèëEÉÈË]s[aáàäAÁÀÄ]', 'r[aáàäAÁÀÄ]t[oóòöOÓÒÖ][nñNÑ][aáàäAÁÀÄ]', 'r[oóòöOÓÒÖ]bl[eéèëEÉÈË]', 'p[aáàäAÁÀÄ]t[aáàäAÁÀÄ]', '[nñNÑ][eéèëEÉÈË]gr[aáàäAÁÀÄ]']);
      expect(filtro.$and[0].$or.map((o) => Object.keys(o)[0])).to.deep.equal(['nombre', 'modelo', 'variante', 'catalogo']);
      expect(armarFiltroBusqueda('  ')).to.equal(null);
      expect(armarFiltroBusqueda(undefined)).to.equal(null);
      expect(armarFiltroBusqueda('¿cuánto sale?')).to.equal(null);
    });

    it('pasa los plurales a singular', () => {
      expect(['sillas', 'sillones', 'bancos', 'mesas', 'rieles', 'pino', 'tres'].map(singular)).to.deep.equal([
        'silla', 'sillon', 'banco', 'mesa', 'riel', 'pino', 'tres',
      ]);
    });
  });

  describe('buscarProductos', () => {
    it('devuelve productos con el DTO público, sin costos', async () => {
      dao.buscarPublicos.resolves([producto()]);
      const { executeTool } = crearHerramientasPublicas({ dao });

      const r = await executeTool('buscarProductos', { texto: 'mesa ratona' });

      expect(r.cantidad).to.equal(1);
      expect(r.productos[0]).to.have.all.keys(...CAMPOS_PRODUCTO_PUBLICO);
      expect(r.productos[0]).to.include({ nombre: 'Mesa ratona', precio: 100000, hayStock: true });
      expect(JSON.stringify(r)).to.not.match(/costo|ganancia|70000|30000/);
      const [filtro, limite] = dao.buscarPublicos.firstCall.args;
      expect(filtro.$and).to.have.length(2);
      expect(limite).to.equal(MAX_RESULTADOS_BUSQUEDA);
    });

    it('sin texto útil no consulta la base', async () => {
      const { executeTool } = crearHerramientasPublicas({ dao });
      expect(await executeTool('buscarProductos', { texto: ' ' })).to.have.property('error');
      expect(dao.buscarPublicos.called).to.equal(false);
    });
  });

  describe('verProducto', () => {
    it('id inválido o producto no visible → encontrado: false', async () => {
      const { executeTool } = crearHerramientasPublicas({ dao });
      expect(await executeTool('verProducto', { id: 'no-es-un-id' })).to.deep.equal({ encontrado: false });
      expect(dao.getPublicoById.called).to.equal(false);
      expect(await executeTool('verProducto', { id: ID })).to.deep.equal({ encontrado: false });
    });

    it('devuelve el detalle y las otras variantes del mismo modelo', async () => {
      dao.getPublicoById.resolves(producto());
      dao.buscarPublicos.resolves([producto({ _id: '64b000000000000000000002', variante: 'pino', precio: 80000, stock: 0, diasFabricacion: 10 })]);
      const { executeTool } = crearHerramientasPublicas({ dao });

      const r = await executeTool('verProducto', { id: ID });

      expect(r.encontrado).to.equal(true);
      expect(r.producto.variante).to.equal('paraiso');
      expect(r.otrasVariantes).to.deep.equal([
        { id: '64b000000000000000000002', variante: 'pino', precio: 80000, disponibilidad: 'Sin stock por ahora: se fabrica a pedido en 10 días.' },
      ]);
      const [filtro] = dao.buscarPublicos.firstCall.args;
      expect(filtro).to.deep.equal({ modelo: 'ratona', _id: { $ne: ID } });
      expect(JSON.stringify(r)).to.not.match(/costo|ganancia/);
    });
  });

  describe('infoNegocio', () => {
    const crear = (info = INFO) => crearHerramientasPublicas({ dao, getInfoPublica: async () => info }).executeTool;

    it('devuelve el tema pedido', async () => {
      expect(await crear()('infoNegocio', { tema: 'envios' })).to.deep.equal({ tema: 'envios', texto: 'CABA $8.000' });
      expect(await crear()('infoNegocio', { tema: 'faq' })).to.deep.equal({ tema: 'faq', faq: INFO.infoPublica.faq });
    });

    it('un tema sin cargar avisa sinDatos (para que no invente)', async () => {
      expect(await crear()('infoNegocio', { tema: 'garantia' })).to.deep.equal({ tema: 'garantia', sinDatos: true });
      expect(await crear(INFO_VACIA)('infoNegocio', { tema: 'faq' })).to.deep.equal({ tema: 'faq', sinDatos: true });
      expect(await crear(INFO_VACIA)('infoNegocio', { tema: 'todo' })).to.deep.equal({ tema: 'todo', sinDatos: true });
    });

    it('"todo" devuelve solo lo cargado y nunca el estado del bot', async () => {
      const r = await crear()('infoNegocio', { tema: 'todo' });
      expect(r.info).to.have.all.keys('envios', 'formasPago', 'horarioAtencion', 'faq');
      expect(JSON.stringify(r)).to.not.include('botActivo');
    });

    it('tema desconocido → error', async () => {
      expect(await crear()('infoNegocio', { tema: 'precios' })).to.have.property('error');
    });
  });

  describe('derivarAHumano', () => {
    it('avisa a quien llama y deja registrada la derivación', async () => {
      const onDerivar = sinon.stub().resolves();
      const h = crearHerramientasPublicas({ dao, onDerivar });
      expect(h.derivacion()).to.equal(null);

      const r = await h.executeTool('derivarAHumano', { motivo: 'a_medida', resumen: '  Mesa 2x1 m para quincho  ' });

      expect(r.derivado).to.equal(true);
      expect(onDerivar.calledOnceWith({ motivo: 'a_medida', resumen: 'Mesa 2x1 m para quincho' })).to.equal(true);
      expect(h.derivacion()).to.deep.equal({ motivo: 'a_medida', resumen: 'Mesa 2x1 m para quincho' });
    });

    it('motivo inválido queda como no_resuelto y si falla el aviso igual deriva', async () => {
      const h = crearHerramientasPublicas({ dao, onDerivar: sinon.stub().rejects(new Error('mail caído')) });
      const r = await h.executeTool('derivarAHumano', { motivo: 'cualquiera', resumen: 'x'.repeat(2000) });
      expect(r.derivado).to.equal(true);
      expect(h.derivacion().motivo).to.equal('no_resuelto');
      expect(h.derivacion().resumen).to.have.length(1000);
    });
  });

  it('herramienta desconocida o heredada del prototipo → error', async () => {
    const { executeTool } = crearHerramientasPublicas({ dao });
    expect(await executeTool('crearVenta', {})).to.deep.equal({ error: 'Herramienta desconocida: crearVenta' });
    expect(await executeTool('toString', {})).to.have.property('error');
  });
});
