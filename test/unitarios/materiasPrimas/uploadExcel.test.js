import { expect } from 'chai';
import express from 'express';
import request from 'supertest';
import { subirExcel, MAX_MB_EXCEL } from '../../../src/middlewares/uploadExcel.js';

const crearApp = () => {
  const app = express();
  app.post('/import', subirExcel, (req, res) =>
    res.json({ archivo: req.file?.originalname ?? null, bytes: req.file?.buffer?.length ?? 0 }),
  );
  return app;
};

const archivo = (bytes = 10) => Buffer.alloc(bytes, 1);

describe('middleware subirExcel', () => {
  it('acepta .xlsx y .xls con cualquier mimetype', async () => {
    for (const [filename, contentType] of [
      ['materias.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
      ['viejo.xls', 'application/vnd.ms-excel'],
      ['MAYUS.XLSX', 'application/octet-stream'],
    ]) {
      const res = await request(crearApp()).post('/import').attach('file', archivo(), { filename, contentType });
      expect(res.status, filename).to.equal(200);
      expect(res.body.archivo).to.equal(filename);
    }
  });

  it(`rechaza con 400 un Excel de más de ${MAX_MB_EXCEL} MB`, async () => {
    const res = await request(crearApp())
      .post('/import')
      .attach('file', archivo(MAX_MB_EXCEL * 1024 * 1024 + 1), { filename: 'grande.xlsx' });
    expect(res.status).to.equal(400);
    expect(res.body.mensaje).to.equal(`El Excel puede pesar hasta ${MAX_MB_EXCEL} MB.`);
  });

  it('rechaza con 400 archivos que no son Excel', async () => {
    for (const filename of ['datos.csv', 'plano.pdf', 'script.js']) {
      const res = await request(crearApp()).post('/import').attach('file', archivo(), { filename });
      expect(res.status, filename).to.equal(400);
      expect(res.body.mensaje).to.equal(`"${filename}" no es un Excel válido. Formatos permitidos: .xlsx o .xls.`);
    }
  });

  it('rechaza con 400 más de un archivo', async () => {
    const res = await request(crearApp())
      .post('/import')
      .attach('file', archivo(), { filename: 'a.xlsx' })
      .attach('file', archivo(), { filename: 'b.xlsx' });
    expect(res.status).to.equal(400);
    expect(res.body.mensaje).to.equal('Subí un solo archivo por vez.');
  });

  it('rechaza con 400 un archivo en otro campo', async () => {
    const res = await request(crearApp()).post('/import').attach('excel', archivo(), { filename: 'a.xlsx' });
    expect(res.status).to.equal(400);
    expect(res.body.mensaje).to.match(/Campo de archivo no permitido: "excel"/);
  });

  it('sin archivo deja pasar el pedido (el controller responde que falta)', async () => {
    const res = await request(crearApp()).post('/import');
    expect(res.status).to.equal(200);
    expect(res.body.archivo).to.equal(null);
  });
});
