import { expect } from 'chai';
import sinon from 'sinon';
import { armarFilaCatalogo, crearCatalogoBotService } from '../../../src/services/catalogoBot.service.js';

const completo = (extra = {}) => ({
  _id: 'p1',
  nombre: 'Mesa ratona',
  modelo: 'ratona',
  catalogo: 'mesas',
  variante: 'paraiso',
  descripcionBot: 'Mesa de hierro y madera',
  precio: 100000,
  stock: 2,
  imagenes: ['https://img/1.jpg'],
  ...extra,
});

describe('Catálogo del bot', () => {
  describe('armarFilaCatalogo', () => {
    it('un producto completo queda "listo" con la vista previa del bot', () => {
      const f = armarFilaCatalogo(completo());
      expect(f.estado).to.equal('listo');
      expect(f.faltantes).to.deep.equal([]);
      expect(f.vistaPrevia).to.include({ precio: 100000, disponibilidad: 'En stock, se despacha en 2 días.' });
      expect(f).to.include({ visibleEnBot: true, activo: true, diasEntregaConStock: 2, diasFabricacion: null, stock: 2 });
    });

    it('incluye el stock por variante (y vacío si no tiene variantes)', () => {
      expect(armarFilaCatalogo(completo()).variantes).to.deep.equal([]);
      const f = armarFilaCatalogo(
        completo({ stock: 5, variantes: [{ _id: 'v1', nombre: 'Negra', stock: 3 }, { _id: 'v2', nombre: 'Blanca', stock: 2 }] })
      );
      expect(f.variantes).to.deep.equal([
        { _id: 'v1', nombre: 'Negra', stock: 3 },
        { _id: 'v2', nombre: 'Blanca', stock: 2 },
      ]);
      expect(f.stock).to.equal(5);
    });

    it('marca lo que falta: descripción, precio, foto y días de fabricación sin stock', () => {
      const f = armarFilaCatalogo({ _id: 'p2', nombre: 'Banco', modelo: 'banco', precio: 0, stock: 0 });
      expect(f.estado).to.equal('incompleto');
      expect(f.faltantes).to.deep.equal(['descripcion', 'precio', 'foto', 'diasFabricacion']);
    });

    it('la descripción común alcanza, y con stock no hacen falta días de fabricación', () => {
      const f = armarFilaCatalogo(completo({ descripcionBot: '', descripcion: 'Banco de pino', diasFabricacion: undefined }));
      expect(f.faltantes).to.deep.equal([]);
    });

    it('sin stock pero con días de fabricación está completo', () => {
      const f = armarFilaCatalogo(completo({ stock: 0, diasFabricacion: 15 }));
      expect(f.faltantes).to.deep.equal([]);
      expect(f.vistaPrevia.disponibilidad).to.equal('Sin stock por ahora: se fabrica a pedido en 15 días.');
    });

    it('ocultos o inactivos quedan como "oculto" aunque les falte algo', () => {
      expect(armarFilaCatalogo(completo({ visibleEnBot: false, precio: 0 })).estado).to.equal('oculto');
      expect(armarFilaCatalogo(completo({ activo: false })).estado).to.equal('oculto');
    });

    it('avisa la variante solo si hay más de un producto visible del mismo modelo', () => {
      const sinVariante = completo({ variante: '' });
      expect(armarFilaCatalogo(sinVariante, new Map([['ratona', 1]])).avisos).to.deep.equal([]);
      expect(armarFilaCatalogo(sinVariante, new Map([['ratona', 2]])).avisos).to.deep.equal(['variante']);
      expect(armarFilaCatalogo(completo(), new Map([['ratona', 2]])).avisos).to.deep.equal([]);
      // el aviso no lo vuelve incompleto
      expect(armarFilaCatalogo(sinVariante, new Map([['ratona', 2]])).estado).to.equal('listo');
    });

    it('no expone costos ni la plantilla', () => {
      const f = armarFilaCatalogo(completo({ planillaCosto: { costoTotal: 77777, ganancia: 22222, items: [] } }));
      expect(JSON.stringify(f)).to.not.match(/77777|22222|costo|ganancia|planilla/);
    });
  });

  describe('getCatalogo', () => {
    it('resume el avance (sin contar ocultos), ordena por nombre y cuenta variantes por modelo visible', async () => {
      const dao = {
        getAll: sinon.stub().resolves([
          completo({ _id: 'a', nombre: 'Silla', modelo: 'silla', variante: '' }),
          completo({ _id: 'b', nombre: 'Mesa ratona', variante: '' }),
          completo({ _id: 'c', nombre: 'Mesa ratona', variante: 'pino', precio: 0 }),
          completo({ _id: 'd', nombre: 'Mesa ratona', variante: 'roble', visibleEnBot: false }),
        ]),
      };

      const r = await crearCatalogoBotService(dao).getCatalogo();

      expect(r.resumen).to.deep.equal({ total: 3, listos: 2, incompletos: 1, ocultos: 1 });
      expect(r.productos.map((p) => p._id)).to.deep.equal(['b', 'c', 'd', 'a']);
      expect(r.productos.find((p) => p._id === 'b').avisos).to.deep.equal(['variante']); // 2 ratonas visibles
      expect(r.productos.find((p) => p._id === 'a').avisos).to.deep.equal([]);
    });
  });
});
