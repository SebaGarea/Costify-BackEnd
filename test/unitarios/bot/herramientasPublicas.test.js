import { expect } from 'chai';
import sinon from 'sinon';
import {
  crearHerramientasPublicas,
  singular,
  urlFotoValida,
  DECLARACIONES_PUBLICAS,
  MAX_RESULTADOS_BUSQUEDA,
  MAX_FOTOS_POR_RESPUESTA,
  MAX_FOTOS_TODAS,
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
    dao = {
      buscarPublicos: sinon.stub().resolves([]),
      getPublicoById: sinon.stub().resolves(null),
      listarParaBusqueda: sinon.stub().resolves([]),
    };
  });

  describe('declaraciones', () => {
    it('son exactamente las 6 públicas y ninguna interna', () => {
      const nombres = DECLARACIONES_PUBLICAS.map((t) => t.name);
      expect(nombres).to.deep.equal(['buscarProductos', 'enviarFotoProducto', 'verProducto', 'infoNegocio', 'anotarPreguntaPendiente', 'derivarAHumano']);
      const internas = toolDeclarations.map((t) => t.name);
      expect(nombres.filter((n) => internas.includes(n))).to.deep.equal([]);
      for (const t of DECLARACIONES_PUBLICAS) {
        expect(t.input_schema.type).to.equal('object');
        expect(t.description).to.be.a('string').and.not.empty;
      }
    });
  });

  describe('búsqueda', () => {
    it('pasa los plurales a singular', () => {
      expect(['sillas', 'sillones', 'bancos', 'mesas', 'rieles', 'pino', 'tres'].map(singular)).to.deep.equal([
        'silla', 'sillon', 'banco', 'mesa', 'riel', 'pino', 'tres',
      ]);
    });
  });

  const KIRI = (id, variante, extra = {}) => producto({ _id: id, nombre: 'Mesa Kiri-Khan', modelo: 'kiri-khan', variante, catalogo: 'mesas', ...extra });
  const ID_K1 = '64b0000000000000000000a1';
  const ID_K2 = '64b0000000000000000000a2';
  const ID_K3 = '64b0000000000000000000a3';
  const ID_R = '64b0000000000000000000b1';
  const livianos = [
    { _id: ID_K1, nombre: 'Mesa Kiri-Khan', modelo: 'kiri-khan', variante: 'mix maderas duras', catalogo: 'mesas' },
    { _id: ID_K2, nombre: 'Mesa Kiri-Khan', modelo: 'kiri-khan', variante: 'paraiso', catalogo: 'mesas' },
    { _id: ID_K3, nombre: 'Mesa Kiri-Khan', modelo: 'kiri-khan', variante: 'pino', catalogo: 'mesas' },
    { _id: ID_R, nombre: 'Mesa ratona industrial', modelo: 'ratona-industrial', variante: '', catalogo: 'muebles' },
  ];

  describe('buscarProductos', () => {
    it('devuelve productos con el DTO público, sin costos', async () => {
      dao.listarParaBusqueda.resolves([{ _id: ID, nombre: 'Mesa ratona', modelo: 'ratona', variante: 'paraiso', catalogo: 'mesas' }]);
      dao.buscarPublicos.resolves([producto()]);
      const { executeTool } = crearHerramientasPublicas({ dao });

      const r = await executeTool('buscarProductos', { texto: 'mesa ratona' });

      expect(r.cantidad).to.equal(1);
      expect(r).to.not.have.property('parcial');
      expect(r.productos[0]).to.have.all.keys(...CAMPOS_PRODUCTO_PUBLICO);
      expect(r.productos[0]).to.include({ nombre: 'Mesa ratona', precio: 100000, hayStock: true });
      expect(JSON.stringify(r)).to.not.match(/costo|ganancia|70000|30000/);
      const [filtro, limite] = dao.buscarPublicos.firstCall.args;
      expect(filtro).to.deep.equal({ _id: { $in: [ID] } });
      expect(limite).to.equal(MAX_RESULTADOS_BUSQUEDA);
    });

    it('sin texto útil no consulta la base', async () => {
      const { executeTool } = crearHerramientasPublicas({ dao });
      expect(await executeTool('buscarProductos', { texto: ' ' })).to.have.property('error');
      expect(await executeTool('buscarProductos', { texto: '¿cuánto sale?' })).to.have.property('error');
      expect(dao.listarParaBusqueda.called).to.equal(false);
      expect(dao.buscarPublicos.called).to.equal(false);
    });

    it('sin coincidencias no trae productos de la base', async () => {
      dao.listarParaBusqueda.resolves(livianos);
      const { executeTool } = crearHerramientasPublicas({ dao });
      expect(await executeTool('buscarProductos', { texto: 'zzzzzz' })).to.deep.equal({ cantidad: 0, productos: [] });
      expect(dao.buscarPublicos.called).to.equal(false);
    });

    for (const consulta of ['kirikan', 'kiri khan', 'Kiri-Khan', 'KIRIKHAN', 'Valor de la mesa kirikan?']) {
      it(`"${consulta}" encuentra todas las Kiri-Khan con su precio`, async () => {
        dao.listarParaBusqueda.resolves(livianos);
        dao.buscarPublicos.resolves([KIRI(ID_K3, 'pino', { precio: 300000 }), KIRI(ID_K1, 'mix maderas duras', { precio: 450000 }), KIRI(ID_K2, 'paraiso', { precio: 400000 })]);
        const { executeTool } = crearHerramientasPublicas({ dao });

        const r = await executeTool('buscarProductos', { texto: consulta });

        expect(dao.buscarPublicos.firstCall.args[0]._id.$in).to.have.members([ID_K1, ID_K2, ID_K3]);
        expect(r.cantidad).to.equal(3);
        expect(r.productos.map((p) => p.precio)).to.have.members([450000, 400000, 300000]);
      });
    }

    it('"mesa kirikan maderas duras" va directo a la variante mix maderas duras', async () => {
      dao.listarParaBusqueda.resolves(livianos);
      dao.buscarPublicos.resolves([KIRI(ID_K1, 'mix maderas duras', { precio: 450000 })]);
      const { executeTool } = crearHerramientasPublicas({ dao });

      const r = await executeTool('buscarProductos', { texto: 'mesa kirikan maderas duras' });

      expect(dao.buscarPublicos.firstCall.args[0]).to.deep.equal({ _id: { $in: [ID_K1] } });
      expect(r).to.not.have.property('parcial');
      expect(r.productos[0]).to.include({ variante: 'mix maderas duras', precio: 450000 });
    });

    it('variante que no existe: devuelve todas las Kiri-Khan como parcial para que el cliente elija', async () => {
      dao.listarParaBusqueda.resolves(livianos);
      dao.buscarPublicos.resolves([KIRI(ID_K1, 'mix maderas duras'), KIRI(ID_K2, 'paraiso'), KIRI(ID_K3, 'pino')]);
      const { executeTool } = crearHerramientasPublicas({ dao });

      const r = await executeTool('buscarProductos', { texto: 'mesa kirikan roble' });

      expect(dao.buscarPublicos.firstCall.args[0]._id.$in).to.have.members([ID_K1, ID_K2, ID_K3]);
      expect(dao.buscarPublicos.firstCall.args[0]._id.$in).to.not.include(ID_R);
      expect(r).to.include({ parcial: true, cantidad: 3 });
      expect(r.noEncontrado).to.deep.equal(['roble']);
      expect(r.indicacion).to.be.a('string').and.not.empty;
    });

    it('conserva el orden de relevancia aunque la base devuelva por nombre', async () => {
      dao.listarParaBusqueda.resolves(livianos);
      // La base los devuelve en otro orden: primero la que mejor coincide (maderas duras), después el resto de la familia.
      dao.buscarPublicos.resolves([KIRI(ID_K3, 'pino'), KIRI(ID_K2, 'paraiso'), KIRI(ID_K1, 'mix maderas duras')]);
      const { executeTool } = crearHerramientasPublicas({ dao });
      const r = await executeTool('buscarProductos', { texto: 'kirikan roble duras' });
      expect(r.productos[0].id).to.equal(ID_K1);
      expect(r.productos.map((p) => p.id)).to.have.members([ID_K1, ID_K2, ID_K3]);
    });
  });

  describe('buscarProductos con muchas coincidencias', () => {
    // 14 "mesa" como en producción: la Nord y la Maya (catálogo "mesa") más 12 de otros tipos.
    const otras = Array.from({ length: 12 }, (_, i) => ({
      _id: `64b0000000000000000001${String(i).padStart(2, '0')}`,
      nombre: `Mesa de Arrime ${i}`,
      modelo: `arrime ${i}`,
      variante: '',
      catalogo: 'mesa de arrime',
    }));
    const NORD = { _id: '64b0000000000000000009aa', nombre: 'Mesa Guayubira Nord', modelo: 'nord', variante: '', catalogo: 'mesa' };
    const MAYA = { _id: '64b0000000000000000009bb', nombre: 'Mesa Peteribi Maia', modelo: 'peteribi maia', variante: '', catalogo: 'mesa' };
    const TODAS = [...otras, NORD, MAYA];
    const conCosto = (p) => producto({ ...p, stock: 0 });

    const buscarMesa = async (texto = 'mesa') => {
      dao.listarParaBusqueda.resolves(TODAS);
      dao.buscarPublicos.callsFake(async (filtro) => TODAS.filter((p) => filtro._id.$in.includes(String(p._id))).map(conCosto));
      return crearHerramientasPublicas({ dao }).executeTool('buscarProductos', { texto });
    };

    it('regresión: "mesa" incluye a la Maya y avisa hayMas y total para que el bot pregunte qué tipo busca', async () => {
      const r = await buscarMesa();
      const nombres = r.productos.map((p) => p.nombre);
      expect(nombres.slice(0, 2)).to.deep.equal(['Mesa Guayubira Nord', 'Mesa Peteribi Maia']);
      expect(r.hayMas).to.equal(true);
      expect(r.total).to.equal(14);
      expect(r.cantidad).to.equal(3); // Nord, Maya y un representante de arrime
      expect(r.indicacion).to.match(/preguntale cuál busca/);
    });

    it('el representante de cada tipo trae masDelMismoTipo y los demás no', async () => {
      const r = await buscarMesa();
      const arrime = r.productos.find((p) => /Arrime/.test(p.nombre));
      expect(arrime.masDelMismoTipo).to.equal(11);
      expect(r.productos.filter((p) => 'masDelMismoTipo' in p)).to.have.length(1);
    });

    it('nunca expone costos aunque se agrupe', async () => {
      const r = await buscarMesa();
      for (const p of r.productos) expect(Object.keys(p).filter((k) => !CAMPOS_PRODUCTO_PUBLICO.includes(k) && k !== 'masDelMismoTipo')).to.deep.equal([]);
      expect(JSON.stringify(r)).to.not.match(/costoTotal|ganancia|planillaCosto/);
    });

    it('pidiendo un tipo concreto devuelve todas sus opciones y no avisa hayMas', async () => {
      const r = await buscarMesa('mesa de arrime');
      expect(r.cantidad).to.equal(12);
      expect(r.hayMas).to.equal(undefined);
      expect(r.productos.some((p) => 'masDelMismoTipo' in p)).to.equal(false);
    });

    it('con pocas coincidencias el resultado no cambia (sin hayMas ni total)', async () => {
      dao.listarParaBusqueda.resolves([NORD, MAYA]);
      dao.buscarPublicos.callsFake(async (filtro) => [NORD, MAYA].filter((p) => filtro._id.$in.includes(String(p._id))).map(conCosto));
      const r = await crearHerramientasPublicas({ dao }).executeTool('buscarProductos', { texto: 'mesa' });
      expect(r.cantidad).to.equal(2);
      expect(r).to.not.have.any.keys('hayMas', 'total');
    });
  });

  describe('enviarFotoProducto', () => {
    const FOTO = 'https://res.cloudinary.com/demo/image/upload/v1/kiri.jpg';

    it('encola la foto del producto y no la repite', async () => {
      dao.getPublicoById.resolves(producto({ imagenes: [FOTO, 'https://x.test/otra.jpg'] }));
      const h = crearHerramientasPublicas({ dao });

      expect(await h.executeTool('enviarFotoProducto', { id: ID })).to.include({ enviada: true });
      expect(await h.executeTool('enviarFotoProducto', { id: ID })).to.include({ enviada: true });

      expect(h.fotos()).to.deep.equal([FOTO]);
    });

    it('con todas: true manda todas las imágenes del producto (la descriptiva incluida), hasta el tope', async () => {
      const imgs = ['https://x.test/1.jpg', 'https://x.test/2.jpg', 'https://x.test/3.jpg', 'https://x.test/4.jpg', 'https://x.test/5.jpg', 'http://inseguro.test/6.jpg'];
      dao.getPublicoById.resolves(producto({ imagenes: imgs }));
      const h = crearHerramientasPublicas({ dao });
      const r = await h.executeTool('enviarFotoProducto', { id: ID, todas: true });
      expect(r).to.include({ enviada: true, cantidad: 5 });
      expect(h.fotos()).to.deep.equal(imgs.slice(0, MAX_FOTOS_TODAS));
    });

    it('sin todas manda solo la primera, como siempre', async () => {
      dao.getPublicoById.resolves(producto({ imagenes: ['https://x.test/1.jpg', 'https://x.test/2.jpg', 'https://x.test/3.jpg'] }));
      const h = crearHerramientasPublicas({ dao });
      await h.executeTool('enviarFotoProducto', { id: ID });
      expect(h.fotos()).to.deep.equal(['https://x.test/1.jpg']);
    });

    it('sin foto, con foto no https o con id inválido: no manda nada', async () => {
      const h = crearHerramientasPublicas({ dao });
      dao.getPublicoById.resolves(producto({ imagenes: [] }));
      expect(await h.executeTool('enviarFotoProducto', { id: ID })).to.include({ enviada: false, motivo: 'sin_foto' });
      dao.getPublicoById.resolves(producto({ imagenes: ['http://inseguro.test/a.jpg'] }));
      expect(await h.executeTool('enviarFotoProducto', { id: ID })).to.include({ enviada: false, motivo: 'sin_foto' });
      expect(await h.executeTool('enviarFotoProducto', { id: 'nope' })).to.include({ enviada: false, motivo: 'producto_no_encontrado' });
      dao.getPublicoById.resolves(null);
      expect(await h.executeTool('enviarFotoProducto', { id: ID })).to.include({ enviada: false, motivo: 'producto_no_encontrado' });
      expect(h.fotos()).to.deep.equal([]);
    });

    it(`manda como mucho ${MAX_FOTOS_POR_RESPUESTA} fotos por respuesta`, async () => {
      const h = crearHerramientasPublicas({ dao });
      for (let i = 0; i < MAX_FOTOS_POR_RESPUESTA + 2; i++) {
        dao.getPublicoById.resolves(producto({ imagenes: [`https://x.test/${i}.jpg`] }));
        await h.executeTool('enviarFotoProducto', { id: ID });
      }
      expect(h.fotos()).to.have.length(MAX_FOTOS_POR_RESPUESTA);
    });

    it('urlFotoValida solo acepta https', () => {
      expect(urlFotoValida('https://a.test/x.jpg')).to.equal(true);
      for (const u of ['http://a.test/x.jpg', 'javascript:alert(1)', '', null, undefined, 'https://a b']) expect(urlFotoValida(u), String(u)).to.equal(false);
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

  describe('anotarPreguntaPendiente', () => {
    it('anota la duda sin derivar', async () => {
      const onAnotarPregunta = sinon.stub().resolves();
      const h = crearHerramientasPublicas({ dao, onAnotarPregunta });
      const r = await h.executeTool('anotarPreguntaPendiente', { pregunta: '  ¿Cómo se fija el soporte de la barra Liber?  ' });
      expect(r).to.include({ anotada: true });
      expect(onAnotarPregunta.calledOnceWith({ pregunta: '¿Cómo se fija el soporte de la barra Liber?' })).to.equal(true);
      expect(h.derivacion()).to.equal(null);
    });

    it('sin texto no anota, y si falla el guardado igual responde', async () => {
      const onAnotarPregunta = sinon.stub().rejects(new Error('db'));
      const h = crearHerramientasPublicas({ dao, onAnotarPregunta });
      expect(await h.executeTool('anotarPreguntaPendiente', { pregunta: '  ' })).to.include({ anotada: false });
      expect(await h.executeTool('anotarPreguntaPendiente', { pregunta: 'algo' })).to.include({ anotada: true });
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
