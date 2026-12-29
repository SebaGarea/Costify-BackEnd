import { expect } from 'chai';
import { BadRequestError } from '@anthropic-ai/sdk';
import { __testing } from '../../../src/services/ai.service.js';
import {
  responderClientePublico,
  SYSTEM_VENDEDOR,
  LIMITES_ASISTENTE_PUBLICO,
} from '../../../src/services/asistentePublico.service.js';

// Cliente falso de Anthropic: cada llamada a messages.stream consume el siguiente guion.
const crearClienteFalso = (guiones) => {
  const llamadas = [];
  const client = {
    messages: {
      stream: (params) => {
        llamadas.push({ ...params, messages: [...params.messages] });
        const guion = guiones.shift();
        if (!guion) throw new Error('No hay más guiones en el cliente falso');
        const listeners = { text: [], streamEvent: [] };
        const stream = {
          on(evento, cb) {
            (listeners[evento] ||= []).push(cb);
            return stream;
          },
          async finalMessage() {
            for (const t of guion.texts || []) listeners.text.forEach((cb) => cb(t));
            if (guion.error) throw guion.error;
            return guion.message;
          },
        };
        return stream;
      },
    },
  };
  __testing.setClient(client);
  return llamadas;
};

const respuesta = (text) => ({ texts: [text], message: { stop_reason: 'end_turn', content: [{ type: 'text', text }] } });
const hola = [{ role: 'user', content: 'Hola, ¿cuánto sale la mesa ratona?' }];

describe('asistentePublico.service (bot de ventas)', () => {
  const envOriginal = {};
  const VARS = ['AI_MODEL_PUBLICO', 'AI_MODEL_INTERNO', 'AI_EFFORT_PUBLICO', 'BOT_NOMBRE_NEGOCIO'];

  beforeEach(() => {
    VARS.forEach((v) => {
      envOriginal[v] = process.env[v];
      delete process.env[v];
    });
    __testing.setSleep(async () => {});
  });

  afterEach(() => {
    VARS.forEach((v) => {
      if (envOriginal[v] === undefined) delete process.env[v];
      else process.env[v] = envOriginal[v];
    });
    __testing.setClient(null);
    __testing.resetEffortCache();
  });

  describe('prompt de vendedor', () => {
    const prompt = SYSTEM_VENDEDOR();

    it('tiene las reglas clave: no inventar, no hablar de costos, derivar, no cerrar ventas', () => {
      expect(prompt).to.include('El Portal Herrería');
      expect(prompt).to.match(/Nunca los inventes/);
      expect(prompt).to.match(/No hablás de costos, márgenes, ganancias/);
      expect(prompt).to.match(/derivarAHumano/);
      expect(prompt).to.match(/No cerrás ventas/);
      expect(prompt).to.match(/trabajos a medida/);
    });

    it('intenta resolver antes de derivar: un dato que falta no es motivo para derivar', () => {
      expect(prompt).to.match(/TRATÁ DE RESOLVER ANTES DE DERIVAR/);
      expect(prompt).to.match(/anotarPreguntaPendiente/);
      expect(prompt).to.match(/solo en estos casos/);
      expect(prompt).to.not.match(/o no estás seguro de la respuesta/);
    });

    it('barras de balcón: siempre manda todas las imágenes y avisa del soporte y el espacio mínimo', () => {
      expect(prompt).to.match(/Barras de balcón[^\n]*SIEMPRE enviarFotoProducto con todas: true/);
      expect(prompt).to.match(/espacio mínimo/);
      expect(prompt).to.match(/No inventes medidas del soporte/);
    });

    it('tiene las reglas de venta: arranque natural, precio por transferencia, Tienda Nube, envío', () => {
      expect(prompt).to.match(/No arranques con "Encontré/);
      expect(prompt).to.match(/precio es por transferencia/);
      expect(prompt).to.include('https://elportall.mitiendanube.com');
      expect(prompt).to.match(/Vendemos por Tienda Nube/);
      expect(prompt).to.match(/Banfield Oeste/);
      expect(prompt).to.match(/código postal/);
    });

    it('pide un formato amigable para Instagram: emojis, saltos de línea y viñetas con ícono', () => {
      expect(prompt).to.match(/saltos de línea/);
      expect(prompt).to.match(/emojis, sin exagerar/);
      expect(prompt).to.match(/viñetas cortas, una por línea, empezando con un ícono/);
      ['💰', '📏', '🚚'].forEach((icono) => expect(prompt).to.include(icono));
      expect(prompt).to.match(/Precio:/);
      expect(prompt).to.match(/Medidas:/);
      expect(prompt).to.match(/Envío:/);
      expect(prompt).to.match(/nunca inventes una línea/);
    });

    it('prohíbe el markdown que Instagram no muestra y no lo usa en el ejemplo', () => {
      expect(prompt).to.match(/Instagram no muestra markdown: nada de \*\* ni __ ni # ni tablas/);
      expect(prompt).to.not.match(/Texto plano/);
      // El ejemplo de formato no puede usar markdown ni guiones de lista.
      const ejemplo = prompt.split('Ejemplo de formato')[1].split('Poné solo las líneas')[0];
      expect(ejemplo).to.not.match(/\*\*|__|^\s*[-*] /m);
    });

    it('si la búsqueda trae hayMas, el bot pregunta qué tipo busca en vez de listar todo', () => {
      expect(prompt).to.match(/hayMas: true/);
      expect(prompt).to.match(/preguntale cuál busca/);
      expect(prompt).to.match(/masDelMismoTipo/);
    });

    it('no incluye el resumen interno del negocio ni datos privados', () => {
      expect(prompt).to.not.match(/Resumen del negocio|perfilNegocio|facturaci[oó]n del mes|saldo/i);
    });
  });

  describe('responderClientePublico', () => {
    it('usa el modelo público, el prompt de vendedor y solo las herramientas que recibe', async () => {
      process.env.AI_MODEL_PUBLICO = 'claude-modelo-publico';
      process.env.AI_MODEL_INTERNO = 'claude-modelo-interno';
      const llamadas = crearClienteFalso([respuesta('La mesa ratona sale $120.000.')]);
      const tools = [{ name: 'buscarProductos', description: 'd', input_schema: { type: 'object', properties: {} } }];

      const r = await responderClientePublico({ mensajes: hola, tools });

      expect(r).to.deep.equal({ ok: true, texto: 'La mesa ratona sale $120.000.', herramientas: [] });
      expect(llamadas).to.have.length(1);
      expect(llamadas[0].model).to.equal('claude-modelo-publico');
      expect(llamadas[0].system).to.equal(SYSTEM_VENDEDOR());
      expect(llamadas[0].tools.map((t) => t.name)).to.deep.equal(['buscarProductos']);
    });

    it('sin herramientas no manda tools (nunca las internas ni web_search)', async () => {
      const llamadas = crearClienteFalso([respuesta('Hola!')]);
      await responderClientePublico({ mensajes: hola });
      expect(llamadas[0]).to.not.have.property('tools');
      expect(llamadas[0].model).to.equal('claude-haiku-5-5');
    });

    it('el nombre del negocio se puede configurar', async () => {
      process.env.BOT_NOMBRE_NEGOCIO = 'Herrería Demo';
      const llamadas = crearClienteFalso([respuesta('Hola!')]);
      await responderClientePublico({ mensajes: hola });
      expect(llamadas[0].system).to.include('Herrería Demo').and.not.include('El Portal');
    });

    it('ejecuta las herramientas y devuelve la respuesta final completa', async () => {
      const llamadas = crearClienteFalso([
        {
          message: {
            stop_reason: 'tool_use',
            content: [{ type: 'tool_use', id: 't1', name: 'buscarProductos', input: { texto: 'mesa ratona' } }],
          },
        },
        { texts: ['Tenemos la mesa ratona ', 'Roble a $120.000.'], message: { stop_reason: 'end_turn', content: [] } },
      ]);
      const ejecutadas = [];

      const r = await responderClientePublico({
        mensajes: hola,
        tools: [{ name: 'buscarProductos', description: 'd', input_schema: { type: 'object', properties: {} } }],
        executeTool: async (name, args) => {
          ejecutadas.push({ name, args });
          return [{ nombre: 'Mesa ratona', variante: 'Roble', precioActual: 120000 }];
        },
      });

      expect(r).to.deep.equal({ ok: true, texto: 'Tenemos la mesa ratona Roble a $120.000.', herramientas: ['buscarProductos'] });
      expect(ejecutadas).to.deep.equal([{ name: 'buscarProductos', args: { texto: 'mesa ratona' } }]);
      expect(llamadas).to.have.length(2);
    });

    it('recorta el historial: últimos N mensajes, largo máximo y sin mensajes vacíos', async () => {
      const llamadas = crearClienteFalso([respuesta('ok')]);
      const { mensajes: max, caracteresPorMensaje } = LIMITES_ASISTENTE_PUBLICO;
      const mensajes = Array.from({ length: max + 5 }, (_, i) => ({
        role: i % 2 === 0 ? 'user' : 'assistant',
        content: `m${i}`,
      }));
      mensajes.push({ role: 'user', content: '   ' }, { role: 'user', content: 'x'.repeat(caracteresPorMensaje + 500) });

      await responderClientePublico({ mensajes });

      const enviados = llamadas[0].messages;
      expect(enviados.length).to.be.at.most(max);
      expect(enviados.at(-1).content).to.have.length(caracteresPorMensaje);
      expect(enviados.every((m) => m.content.trim())).to.equal(true);
      expect(enviados[0].role).to.equal('user');
    });

    it('si el negocio escribió primero en el día, ese mensaje no se pierde', async () => {
      const llamadas = crearClienteFalso([respuesta('ok')]);

      await responderClientePublico({
        mensajes: [{ role: 'assistant', content: 'La Kiri-Khan sale $1' }, { role: 'user', content: 'dale' }],
      });

      expect(llamadas[0].messages.map((m) => m.content)).to.deep.equal(['[Inicio de la charla de hoy]', 'La Kiri-Khan sale $1', 'dale']);
    });

    it('sin mensajes del cliente no llama a la IA', async () => {
      const llamadas = crearClienteFalso([]);
      for (const mensajes of [undefined, [], [{ role: 'user', content: '  ' }], [{ role: 'assistant', content: 'Hola' }]]) {
        expect(await responderClientePublico({ mensajes })).to.deep.equal({ ok: false, motivo: 'sin_mensajes', herramientas: [] });
      }
      expect(llamadas).to.have.length(0);
    });

    it('si la IA falla no lanza: devuelve error_ia para que el canal derive', async () => {
      crearClienteFalso([{ error: new BadRequestError(400, { type: 'error', error: { type: 'invalid_request_error', message: 'x' } }, 'x', new Headers()) }]);
      const r = await responderClientePublico({ mensajes: hola });
      expect(r).to.deep.equal({ ok: false, motivo: 'error_ia', herramientas: [] });
    });

    it('sin API key tampoco lanza', async () => {
      __testing.setClient(null);
      const key = process.env.ANTHROPIC_API_KEY;
      delete process.env.ANTHROPIC_API_KEY;
      try {
        const r = await responderClientePublico({ mensajes: hola });
        expect(r.ok).to.equal(false);
        expect(r.motivo).to.equal('error_ia');
      } finally {
        if (key !== undefined) process.env.ANTHROPIC_API_KEY = key;
      }
    });

    it('una respuesta vacía se informa como respuesta_vacia', async () => {
      crearClienteFalso([respuesta('   ')]);
      const r = await responderClientePublico({ mensajes: hola });
      expect(r).to.deep.equal({ ok: false, motivo: 'respuesta_vacia', herramientas: [] });
    });
  });
});
