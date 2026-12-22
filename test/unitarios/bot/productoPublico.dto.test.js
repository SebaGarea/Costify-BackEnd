import { expect } from 'chai';
import { ProductoPublicoDTO, CAMPOS_PRODUCTO_PUBLICO, disponibilidad } from '../../../src/dtos/productoPublico.dto.js';

// Producto "completo" como sale de attachPrecioActual: con plantilla poblada y todos los datos internos.
const productoInterno = () => ({
  _id: '64b000000000000000000001',
  nombre: 'Mesa ratona',
  descripcion: 'Descripción interna',
  descripcionBot: 'Mesa ratona de hierro y madera, 90x50 cm.',
  catalogo: 'mesas',
  modelo: 'ratona',
  variante: 'paraiso',
  precio: 100000,
  precioActual: 123456.7,
  stock: 3,
  diasEntregaConStock: 2,
  diasFabricacion: 15,
  activo: true,
  visibleEnBot: true,
  imagenes: ['https://img/1.jpg', 'https://img/2.jpg'],
  imagenesPublicIds: ['cloud-id-secreto'],
  planillaCosto: {
    _id: '64b0000000000000000000aa',
    nombre: 'Plantilla secreta',
    costoTotal: 77777,
    ganancia: 45679,
    precioFinal: 123456.7,
    subtotales: { hierro: 30000, madera: 40000 },
    porcentajesPorCategoria: { hierro: 50 },
    items: [{ nombre: 'Caño 20x20', costo: 5555 }],
  },
  createdAt: new Date(),
  updatedAt: new Date(),
  __v: 0,
});

describe('ProductoPublicoDTO (bot de ventas)', () => {
  it('no expone costos, ganancia, plantilla ni datos internos', () => {
    const dto = ProductoPublicoDTO.from(productoInterno());

    expect(dto).to.have.all.keys(...CAMPOS_PRODUCTO_PUBLICO);
    const json = JSON.stringify(dto);
    for (const prohibido of [
      'costo', 'ganancia', 'planilla', 'Plantilla secreta', 'subtotales', 'porcentajes',
      '77777', '45679', '5555', 'cloud-id-secreto', 'Descripción interna', 'imagenesPublicIds',
    ]) {
      expect(json, prohibido).to.not.include(prohibido);
    }
    // stock exacto tampoco: solo si hay o no
    expect(dto).to.not.have.property('stock');
    expect(dto.hayStock).to.equal(true);
  });

  it('arma los campos públicos', () => {
    expect(ProductoPublicoDTO.from(productoInterno())).to.deep.equal({
      id: '64b000000000000000000001',
      nombre: 'Mesa ratona',
      catalogo: 'mesas',
      modelo: 'ratona',
      variante: 'paraiso',
      descripcion: 'Mesa ratona de hierro y madera, 90x50 cm.',
      precio: 123457,
      hayStock: true,
      opciones: [],
      disponibilidad: 'En stock, se despacha en 2 días.',
      foto: 'https://img/1.jpg',
    });
  });

  it('variantes: solo nombre y si hay stock, sin la cantidad ni "Sin especificar"', () => {
    const dto = ProductoPublicoDTO.from({
      ...productoInterno(),
      variantes: [
        { _id: 'v1', nombre: 'Estructura negra', stock: 2 },
        { _id: 'v2', nombre: 'Estructura blanca', stock: 0 },
        { _id: 'v3', nombre: 'Sin especificar', stock: 1 },
      ],
    });
    expect(dto.opciones).to.deep.equal([
      { nombre: 'Estructura negra', hayStock: true },
      { nombre: 'Estructura blanca', hayStock: false },
    ]);
    expect(JSON.stringify(dto.opciones)).to.not.include('"stock"');
  });

  it('producto viejo sin campos del bot: usa la descripción común, precio base y sin foto', () => {
    const dto = ProductoPublicoDTO.from({ _id: 'x', nombre: 'Banco', descripcion: 'Banco de pino', precio: 50000 });
    expect(dto).to.include({ descripcion: 'Banco de pino', precio: 50000, foto: null, variante: '', hayStock: false });
  });

  it('precio inválido o cero queda en null ("a consultar")', () => {
    expect(ProductoPublicoDTO.from({ precio: 0 }).precio).to.equal(null);
    expect(ProductoPublicoDTO.from({ precioActual: NaN, precio: 'x' }).precio).to.equal(null);
  });

  it('fromArray ignora nulos', () => {
    expect(ProductoPublicoDTO.fromArray([null, { nombre: 'A', precio: 1 }])).to.have.length(1);
  });
});

describe('disponibilidad', () => {
  const casos = [
    [{ stock: 2 }, 'En stock, se despacha en 2 días.'], // default 2
    [{ stock: 1, diasEntregaConStock: 5 }, 'En stock, se despacha en 5 días.'],
    [{ stock: 1, diasEntregaConStock: 1 }, 'En stock, con despacho inmediato.'],
    [{ stock: 1, diasEntregaConStock: 0 }, 'En stock, con despacho inmediato.'],
    [{ stock: 0, diasFabricacion: 20 }, 'Sin stock por ahora: se fabrica a pedido en 20 días.'],
    [{ stock: 0, diasFabricacion: 1 }, 'Sin stock por ahora: se fabrica a pedido en 1 día.'],
    [{ stock: -2, diasFabricacion: 10 }, 'Sin stock por ahora: se fabrica a pedido en 10 días.'],
    [{ stock: 0 }, 'Sin stock por ahora: se fabrica a pedido; el plazo lo confirma una persona.'],
    [{}, 'Sin stock por ahora: se fabrica a pedido; el plazo lo confirma una persona.'],
  ];
  for (const [producto, esperado] of casos) {
    it(`${JSON.stringify(producto)} → "${esperado}"`, () => {
      expect(disponibilidad(producto)).to.equal(esperado);
    });
  }
});
