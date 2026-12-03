import { expect } from 'chai';
import express from 'express';
import request from 'supertest';
import { subirImagenesProducto, MAX_IMAGENES, MAX_MB_IMAGEN } from '../../../src/middlewares/uploadImagenes.js';

// App mínima: el middleware y un handler que devuelve lo que recibió.
const crearApp = () => {
  const app = express();
  app.post('/subir', subirImagenesProducto, (req, res) =>
    res.json({ archivos: (req.files || []).map((f) => f.originalname), body: req.body }),
  );
  return app;
};

const imagen = (bytes = 10) => Buffer.alloc(bytes, 1);

describe('middleware subirImagenesProducto', () => {
  it('acepta JPG, PNG y WEBP y deja los campos en req.body', async () => {
    const res = await request(crearApp())
      .post('/subir')
      .field('nombre', 'Mesa')
      .attach('imagenes', imagen(), { filename: 'a.jpg', contentType: 'image/jpeg' })
      .attach('imagenes', imagen(), { filename: 'b.png', contentType: 'image/png' })
      .attach('imagenes', imagen(), { filename: 'c.webp', contentType: 'image/webp' });

    expect(res.status).to.equal(200);
    expect(res.body.archivos).to.deep.equal(['a.jpg', 'b.png', 'c.webp']);
    expect(res.body.body).to.deep.equal({ nombre: 'Mesa' });
  });

  it(`acepta hasta ${MAX_IMAGENES} imágenes`, async () => {
    let req = request(crearApp()).post('/subir');
    for (let i = 0; i < MAX_IMAGENES; i++) {
      req = req.attach('imagenes', imagen(), { filename: `${i}.jpg`, contentType: 'image/jpeg' });
    }
    const res = await req;
    expect(res.status).to.equal(200);
    expect(res.body.archivos).to.have.length(MAX_IMAGENES);
  });

  it(`rechaza con 400 más de ${MAX_IMAGENES} imágenes`, async () => {
    let req = request(crearApp()).post('/subir');
    for (let i = 0; i <= MAX_IMAGENES; i++) {
      req = req.attach('imagenes', imagen(), { filename: `${i}.jpg`, contentType: 'image/jpeg' });
    }
    const res = await req;
    expect(res.status).to.equal(400);
    expect(res.body.mensaje).to.equal(`Podés subir hasta ${MAX_IMAGENES} imágenes por producto.`);
  });

  it(`rechaza con 400 una imagen de más de ${MAX_MB_IMAGEN} MB`, async () => {
    const res = await request(crearApp())
      .post('/subir')
      .attach('imagenes', imagen(MAX_MB_IMAGEN * 1024 * 1024 + 1), { filename: 'grande.jpg', contentType: 'image/jpeg' });
    expect(res.status).to.equal(400);
    expect(res.body.mensaje).to.equal(`Cada imagen puede pesar hasta ${MAX_MB_IMAGEN} MB.`);
  });

  it('rechaza con 400 archivos que no son JPG, PNG o WEBP', async () => {
    for (const [filename, contentType] of [['plano.pdf', 'application/pdf'], ['foto.gif', 'image/gif'], ['x.svg', 'image/svg+xml']]) {
      const res = await request(crearApp())
        .post('/subir')
        .attach('imagenes', imagen(), { filename, contentType });
      expect(res.status, filename).to.equal(400);
      expect(res.body.mensaje).to.equal(`"${filename}" no es una imagen válida. Formatos permitidos: JPG, PNG o WEBP.`);
    }
  });

  it('rechaza con 400 un archivo en otro campo', async () => {
    const res = await request(crearApp())
      .post('/subir')
      .attach('foto', imagen(), { filename: 'a.jpg', contentType: 'image/jpeg' });
    expect(res.status).to.equal(400);
    expect(res.body.mensaje).to.match(/Campo de archivo no permitido: "foto"/);
  });

  it('deja pasar pedidos JSON sin tocarlos', async () => {
    const app = express();
    app.use(express.json());
    app.post('/subir', subirImagenesProducto, (req, res) => res.json({ body: req.body, files: req.files ?? null }));
    const res = await request(app).post('/subir').send({ nombre: 'Mesa' });
    expect(res.status).to.equal(200);
    expect(res.body).to.deep.equal({ body: { nombre: 'Mesa' }, files: null });
  });
});
