import { expect } from 'chai';
import sinon from 'sinon';
import { filtroBusqueda, palabrasBusqueda, patronPalabra, regexPalabra } from '../../../src/utils/busqueda.js';
import { executeTool } from '../../../src/services/herramientas.service.js';
import { ProductoModel, TareasModel, VentasModel } from '../../../src/dao/models/index.js';

// Evalúa en memoria el filtro { $and: [ { $or: [ { campo: RegExp } ] } ] } que arma filtroBusqueda.
const coincide = (filtro, doc) =>
  filtro.$and.every((cond) => cond.$or.some((o) => {
    const [campo, re] = Object.entries(o)[0];
    return re.test(String(doc[campo] ?? ''));
  }));

const CATALOGO = [
  { nombre: 'Portón corredizo', modelo: 'PC-200' },
  { nombre: 'Portón batiente', modelo: 'Doble hoja' },
  { nombre: 'Mesa ratona', modelo: 'Industrial (hierro)' },
  { nombre: 'Baño de pintura', modelo: 'Estándar' },
  { nombre: 'Reja', modelo: 'Ventana' },
];

const buscar = (texto) => {
  const filtro = filtroBusqueda(texto, ['nombre', 'modelo']);
  return CATALOGO.filter((d) => coincide(filtro, d)).map((d) => d.nombre);
};

describe('utils/busqueda', () => {
  it('"porton" encuentra "Portón corredizo" (ignora acentos)', () => {
    expect(buscar('porton')).to.include('Portón corredizo');
  });

  it('"corredizo porton": todas las palabras, en cualquier orden', () => {
    expect(buscar('corredizo porton')).to.deep.equal(['Portón corredizo']);
    expect(buscar('porton batiente')).to.deep.equal(['Portón batiente']);
  });

  it('ignora mayúsculas y acentos del texto buscado', () => {
    expect(buscar('PORTÓN CORREDIZO')).to.deep.equal(['Portón corredizo']);
    expect(buscar('PoRtOn')).to.have.members(['Portón corredizo', 'Portón batiente']);
  });

  it('busca cada palabra en nombre o en modelo', () => {
    expect(buscar('mesa industrial')).to.deep.equal(['Mesa ratona']);
    expect(buscar('porton pc-200')).to.deep.equal(['Portón corredizo']);
  });

  it('la n encuentra la ñ y la e la é', () => {
    expect(buscar('bano estandar')).to.deep.equal(['Baño de pintura']);
  });

  it('caracteres especiales no rompen el regex y se buscan literalmente', () => {
    for (const t of ['(', 'mesa (hierro', '[', '.*', 'a+b', '\\', '?', 'reja)']) {
      expect(() => filtroBusqueda(t, ['nombre', 'modelo']), t).to.not.throw();
    }
    expect(buscar('(hierro)')).to.deep.equal(['Mesa ratona']);
    expect(buscar('.*')).to.deep.equal([]);
    expect(regexPalabra('a+b').test('aab')).to.equal(false);
  });

  it('expande vocales y n en clases de caracteres', () => {
    expect(patronPalabra('porton')).to.equal('p[oóòöô]rt[oóòöô][nñ]');
    expect(patronPalabra('(')).to.equal('\\(');
  });

  it('devuelve null si no hay palabras', () => {
    expect(filtroBusqueda('   ', ['nombre'])).to.equal(null);
    expect(filtroBusqueda(undefined, ['nombre'])).to.equal(null);
    expect(palabrasBusqueda('  Portón   Corredizo ')).to.deep.equal(['porton', 'corredizo']);
  });
});

describe('buscarProducto (herramienta del asistente)', () => {
  afterEach(() => sinon.restore());

  const stubFind = (docs) => {
    const chain = { limit: () => chain, populate: () => chain, lean: async () => docs };
    return sinon.stub(ProductoModel, 'find').returns(chain);
  };

  it('usa el filtro sin acentos sobre nombre y modelo', async () => {
    const find = stubFind([{ nombre: 'Portón corredizo', modelo: 'PC-200', precio: 500000, stock: 1 }]);

    const r = await executeTool('buscarProducto', { texto: 'corredizo porton' });

    const filtro = find.firstCall.args[0];
    expect(coincide(filtro, { nombre: 'Portón corredizo', modelo: '' })).to.equal(true);
    expect(r.items).to.have.length(1);
    expect(r.items[0].nombre).to.equal('Portón corredizo PC-200');
    expect(r).to.not.have.property('pista');
  });

  it('sin resultados devuelve una pista para el modelo', async () => {
    stubFind([]);
    const r = await executeTool('buscarProducto', { texto: 'pergola' });
    expect(r.items).to.deep.equal([]);
    expect(r.pista).to.match(/No hubo coincidencias/);
    expect(r.pista).to.match(/catálogo/);
  });

  it('texto vacío devuelve error sin consultar la base', async () => {
    const find = stubFind([]);
    const r = await executeTool('buscarProducto', { texto: '   ' });
    expect(r.error).to.match(/Falta el texto/);
    expect(find.called).to.equal(false);
  });
});


describe('acciones sobre tareas y ventas: búsqueda sin acentos y una sola coincidencia', () => {
  afterEach(() => sinon.restore());

  // Model.find(filtro).sort(...).limit(n) → docs
  const stubFind = (Model, docs) => {
    const limit = sinon.stub().resolves(docs);
    const find = sinon.stub(Model, 'find').returns({ sort: () => ({ limit }) });
    return { find, limit };
  };
  const tareaDoc = (id, title, extra = {}) => ({
    _id: id, title, status: 'pendiente', priority: 'media',
    save: sinon.stub().resolves(), deleteOne: sinon.stub().resolves(), ...extra,
  });
  const ventaDoc = (id, cliente, productoNombre, extra = {}) => ({
    _id: id, cliente, productoNombre, fecha: new Date('2026-11-10T12:00:00Z'), restan: 1000, valorTotal: 2000,
    estado: 'pendiente', seña: 0, save: sinon.stub().resolves(), ...extra,
  });

  describe('una coincidencia: ejecuta', () => {
    it('completarTarea: "llamar corralon" encuentra "Llamar al corralón" y solo pendientes', async () => {
      const tarea = tareaDoc('t1', 'Llamar al corralón');
      const { find } = stubFind(TareasModel, [tarea]);

      const r = await executeTool('completarTarea', { texto: 'llamar corralon' }, { userId: 'u1' });

      const filtro = find.firstCall.args[0];
      expect(coincide(filtro, { title: 'Llamar al corralón' })).to.equal(true);
      expect(coincide(filtro, { title: 'Llamar a Ricardo' })).to.equal(false);
      expect(filtro.status).to.deep.equal({ $ne: 'hecho' });
      expect(r).to.include({ ok: true, titulo: 'Llamar al corralón' });
      expect(tarea.status).to.equal('hecho');
    });

    it('registrarCobro: "perez martin" encuentra a "Martín Pérez", con saldo pendiente', async () => {
      const venta = ventaDoc('v1', 'Martín Pérez', 'Reja Ventana');
      const { find } = stubFind(VentasModel, [venta]);

      const r = await executeTool('registrarCobro', { cliente: 'perez martin', monto: 400 }, { userId: 'u1' });

      const filtro = find.firstCall.args[0];
      expect(coincide(filtro, { cliente: 'Martín Pérez' })).to.equal(true);
      expect(coincide(filtro, { cliente: 'Martina Gómez' })).to.equal(false);
      expect(filtro.restan).to.deep.equal({ $gt: 0 });
      expect(r).to.include({ ok: true, cobrado: 400, saldoRestante: 600 });
    });

    it('marcarDespachada: cliente y producto, sin acentos y en cualquier orden', async () => {
      const venta = ventaDoc('v1', 'Sofía Ruiz', 'Mesa ratona Industrial');
      const { find } = stubFind(VentasModel, [venta]);

      await executeTool('marcarDespachada', { cliente: 'sofia', producto: 'industrial mesa' }, { userId: 'u1' });

      const filtro = find.firstCall.args[0];
      expect(coincide(filtro, { cliente: 'Sofía Ruiz', productoNombre: 'Mesa ratona Industrial' })).to.equal(true);
      expect(coincide(filtro, { cliente: 'Sofía Ruiz', productoNombre: 'Reja Ventana' })).to.equal(false);
      expect(filtro.estado).to.deep.equal({ $nin: ['despachada', 'cancelada'] });
      expect(venta.estado).to.equal('despachada');
    });
  });

  describe('dos coincidencias: no ejecuta y devuelve candidatos', () => {
    it('registrarCobro devuelve cliente, producto, fecha y saldo y no cobra nada', async () => {
      const a = ventaDoc('aaaaaaaaaaaaaaaaaaaaaaaa', 'Martín Pérez', 'Reja Ventana', { restan: 1000 });
      const b = ventaDoc('bbbbbbbbbbbbbbbbbbbbbbbb', 'Martín Gómez', 'Portón corredizo', { restan: 5000 });
      stubFind(VentasModel, [a, b]);

      const r = await executeTool('registrarCobro', { cliente: 'martin', monto: 400 }, { userId: 'u1' });

      expect(r.ambiguo).to.equal(true);
      expect(r.mensaje).to.match(/No ejecuté nada/);
      expect(r.candidatos).to.deep.equal([
        { id: 'aaaaaaaaaaaaaaaaaaaaaaaa', cliente: 'Martín Pérez', producto: 'Reja Ventana', fecha: a.fecha, saldo: 1000, total: 2000, estado: 'pendiente' },
        { id: 'bbbbbbbbbbbbbbbbbbbbbbbb', cliente: 'Martín Gómez', producto: 'Portón corredizo', fecha: b.fecha, saldo: 5000, total: 2000, estado: 'pendiente' },
      ]);
      expect(a.save.called || b.save.called).to.equal(false);
      expect(a.restan).to.equal(1000);
    });

    it('marcarDespachada no despacha ninguna', async () => {
      const a = ventaDoc('aaaaaaaaaaaaaaaaaaaaaaaa', 'Sofía Ruiz', 'Mesa ratona');
      const b = ventaDoc('bbbbbbbbbbbbbbbbbbbbbbbb', 'Sofía Ruiz', 'Reja');
      stubFind(VentasModel, [a, b]);

      const r = await executeTool('marcarDespachada', { cliente: 'sofia' }, { userId: 'u1' });

      expect(r.ambiguo).to.equal(true);
      expect(r.candidatos.map((c) => c.producto)).to.deep.equal(['Mesa ratona', 'Reja']);
      expect(a.estado).to.equal('pendiente');
      expect(b.estado).to.equal('pendiente');
      expect(a.save.called || b.save.called).to.equal(false);
    });

    it('completarTarea, editarTarea y borrarTarea no tocan ninguna', async () => {
      const a = tareaDoc('aaaaaaaaaaaaaaaaaaaaaaaa', 'Pintar portón de Marcelo', { dueDate: new Date('2026-12-01T12:00:00Z') });
      const b = tareaDoc('bbbbbbbbbbbbbbbbbbbbbbbb', 'Pintar portón de Laura');
      stubFind(TareasModel, [a, b]);

      const r1 = await executeTool('completarTarea', { texto: 'pintar porton' }, { userId: 'u1' });
      const r2 = await executeTool('editarTarea', { texto: 'pintar porton', prioridad: 'alta' }, { userId: 'u1' });
      const r3 = await executeTool('borrarTarea', { texto: 'pintar porton' });

      for (const r of [r1, r2, r3]) {
        expect(r.ambiguo).to.equal(true);
        expect(r.candidatos).to.have.length(2);
      }
      expect(r1.candidatos[0]).to.deep.equal({
        id: 'aaaaaaaaaaaaaaaaaaaaaaaa', titulo: 'Pintar portón de Marcelo', estado: 'pendiente', prioridad: 'media', vence: a.dueDate,
      });
      expect(a.status).to.equal('pendiente');
      expect(a.priority).to.equal('media');
      expect(a.save.called || b.save.called || a.deleteOne.called || b.deleteOne.called).to.equal(false);
    });

    it('con más de 5 coincidencias lista 5 y avisa que hay más', async () => {
      const docs = Array.from({ length: 6 }, (_, i) => ventaDoc(String(i).repeat(24), `Cliente ${i}`, 'Reja'));
      const { limit } = stubFind(VentasModel, docs);

      const r = await executeTool('marcarDespachada', { cliente: 'cliente' }, { userId: 'u1' });

      expect(limit.firstCall.args[0]).to.equal(6);
      expect(r.candidatos).to.have.length(5);
      expect(r.mensaje).to.match(/más de 5/);
    });
  });

  describe('elegir un candidato por id', () => {
    it('registrarCobro con id busca solo ese documento (y mantiene el filtro de saldo)', async () => {
      const venta = ventaDoc('bbbbbbbbbbbbbbbbbbbbbbbb', 'Martín Gómez', 'Portón corredizo', { restan: 5000 });
      const { find } = stubFind(VentasModel, [venta]);

      const r = await executeTool('registrarCobro', { cliente: 'martin', id: 'bbbbbbbbbbbbbbbbbbbbbbbb', monto: 1000 }, { userId: 'u1' });

      expect(find.firstCall.args[0]).to.deep.equal({ _id: 'bbbbbbbbbbbbbbbbbbbbbbbb', restan: { $gt: 0 } });
      expect(r).to.include({ ok: true, cobrado: 1000, saldoRestante: 4000 });
    });

    it('completarTarea con id inválido no consulta la base', async () => {
      const { find } = stubFind(TareasModel, []);
      const r = await executeTool('completarTarea', { id: 'no-es-un-id' }, { userId: 'u1' });
      expect(r.error).to.match(/No encontré/);
      expect(find.called).to.equal(false);
    });
  });

  describe('sin coincidencias o texto inválido', () => {
    it('sin resultados devuelve error y texto con "(" no rompe', async () => {
      const { find } = stubFind(TareasModel, []);
      const r = await executeTool('editarTarea', { texto: 'PORTÓN (casa' }, { userId: 'u1' });
      expect(coincide(find.firstCall.args[0], { title: 'Tomar medidas del portón (casa)' })).to.equal(true);
      expect(r.error).to.match(/No encontré/);
    });

    it('cliente vacío o solo espacios no consulta la base', async () => {
      const { find } = stubFind(VentasModel, []);
      const r = await executeTool('marcarDespachada', { cliente: '   ' }, { userId: 'u1' });
      expect(r.error).to.match(/No encontré|Falta/);
      expect(find.called).to.equal(false);
    });
  });
});
