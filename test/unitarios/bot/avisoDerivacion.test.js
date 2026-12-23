import { expect } from "chai";
import { crearAvisoDerivacion, armarAviso, canalAviso } from "../../../src/services/avisoDerivacion.service.js";

const ENV = [
  "AVISO_DERIVACION_CANAL",
  "WHATSAPP_ACCESS_TOKEN",
  "WHATSAPP_PHONE_NUMBER_ID",
  "AVISO_WHATSAPP_NUMERO",
  "AVISO_WHATSAPP_PLANTILLA",
  "AVISO_EMAIL_PARA",
  "FRONTEND_URL",
];
const CONV = { _id: "abc", canal: "instagram", nombre: "Laura", motivoDerivacion: "compra", resumen: "Quiere la Kiri-Khan negra" };

describe("avisoDerivacion.service (aviso al dueño cuando el bot deriva)", () => {
  const guardado = {};
  beforeEach(() => {
    ENV.forEach((k) => {
      guardado[k] = process.env[k];
      delete process.env[k];
    });
  });
  afterEach(() => {
    ENV.forEach((k) => (guardado[k] === undefined ? delete process.env[k] : (process.env[k] = guardado[k])));
  });

  it("apagado por defecto: no manda nada", async () => {
    let llamadas = 0;
    const r = await crearAvisoDerivacion({ fetchImpl: async () => llamadas++ }).avisar(CONV);
    expect(canalAviso()).to.equal("off");
    expect(r.enviado).to.equal(false);
    expect(llamadas).to.equal(0);
  });

  it("arma el aviso con motivo, resumen y link a Costify", () => {
    process.env.FRONTEND_URL = "https://costify.ejemplo/";
    const a = armarAviso(CONV);
    expect(a).to.deep.equal({
      quien: "Laura",
      canal: "Instagram",
      motivo: "quiere comprar o señar",
      resumen: "Quiere la Kiri-Khan negra",
      link: "https://costify.ejemplo/bot/conversaciones/abc",
    });
  });

  it("WhatsApp con plantilla: manda la plantilla al número configurado", async () => {
    Object.assign(process.env, {
      AVISO_DERIVACION_CANAL: "whatsapp",
      WHATSAPP_ACCESS_TOKEN: "tok",
      WHATSAPP_PHONE_NUMBER_ID: "PHONE1",
      AVISO_WHATSAPP_NUMERO: "+54 9 11 0000-0000",
      AVISO_WHATSAPP_PLANTILLA: "aviso_derivacion",
    });
    let pedido;
    const r = await crearAvisoDerivacion({
      fetchImpl: async (url, opts) => {
        pedido = { url, body: JSON.parse(opts.body) };
        return { ok: true, json: async () => ({}) };
      },
    }).avisar(CONV);
    expect(r.enviado).to.equal(true);
    expect(pedido.url).to.equal("https://graph.facebook.com/v26.0/PHONE1/messages");
    expect(pedido.body.to).to.equal("5491100000000");
    expect(pedido.body.template.name).to.equal("aviso_derivacion");
    expect(pedido.body.template.components[0].parameters).to.have.length(4);
  });

  it("WhatsApp sin plantilla: manda texto", async () => {
    Object.assign(process.env, {
      AVISO_DERIVACION_CANAL: "whatsapp",
      WHATSAPP_ACCESS_TOKEN: "tok",
      WHATSAPP_PHONE_NUMBER_ID: "PHONE1",
      AVISO_WHATSAPP_NUMERO: "5491100000000",
    });
    let body;
    await crearAvisoDerivacion({
      fetchImpl: async (_u, o) => {
        body = JSON.parse(o.body);
        return { ok: true, json: async () => ({}) };
      },
    }).avisar(CONV);
    expect(body.type).to.equal("text");
    expect(body.text.body).to.include("Laura te espera en Instagram");
  });

  it("WhatsApp mal configurado o rechazado: no lanza", async () => {
    process.env.AVISO_DERIVACION_CANAL = "whatsapp";
    const r = await crearAvisoDerivacion({ fetchImpl: async () => ({ ok: false, status: 400, json: async () => ({}) }) }).avisar(CONV);
    expect(r.enviado).to.equal(false);
    expect(r.error).to.include("faltan");
  });

  it("mail: usa el SMTP de Costify", async () => {
    Object.assign(process.env, { AVISO_DERIVACION_CANAL: "email", AVISO_EMAIL_PARA: "dueno@ejemplo.com" });
    const mails = [];
    const r = await crearAvisoDerivacion({ mailer: { sendMail: async (m) => mails.push(m) } }).avisar(CONV);
    expect(r.enviado).to.equal(true);
    expect(mails[0].to).to.equal("dueno@ejemplo.com");
    expect(mails[0].subject).to.include("Laura");
  });
  it("mail: el link lleva a la bandeja del front (/bot/conversaciones/:id) y el asunto nombra al cliente", async () => {
    Object.assign(process.env, {
      AVISO_DERIVACION_CANAL: "email",
      AVISO_EMAIL_PARA: "elportal.herreria@gmail.com",
      FRONTEND_URL: "https://costify.example.com/",
    });
    const mails = [];
    await crearAvisoDerivacion({ mailer: { sendMail: async (m) => mails.push(m) } }).avisar(CONV);
    expect(mails).to.have.length(1);
    expect(mails[0].to).to.equal("elportal.herreria@gmail.com");
    expect(mails[0].text).to.include(`https://costify.example.com/bot/conversaciones/${CONV._id}`);
  });

  it("mail sin AVISO_EMAIL_PARA: no lanza y devuelve el error", async () => {
    Object.assign(process.env, { AVISO_DERIVACION_CANAL: "email" });
    delete process.env.AVISO_EMAIL_PARA;
    const r = await crearAvisoDerivacion({ mailer: { sendMail: async () => {} } }).avisar(CONV);
    expect(r.enviado).to.equal(false);
    expect(r.error).to.include("AVISO_EMAIL_PARA");
  });

  it("el aviso nombra al cliente por su nombre y @usuario (o por uno de los dos)", () => {
    expect(armarAviso({ ...CONV, nombre: "Laura", usuario: "laura.p" }).quien).to.equal("Laura (@laura.p)");
    expect(armarAviso({ ...CONV, nombre: "", usuario: "laura.p" }).quien).to.equal("@laura.p");
    expect(armarAviso({ ...CONV, nombre: "Laura" }).quien).to.equal("Laura");
    expect(armarAviso({ ...CONV, nombre: "" }).quien).to.equal("Un cliente");
  });
});
