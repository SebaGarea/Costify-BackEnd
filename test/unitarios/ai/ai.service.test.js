import { expect } from 'chai';
import { APIError, BadRequestError } from '@anthropic-ai/sdk';
import { streamChat, __testing } from '../../../src/services/ai.service.js';

// Cliente falso: cada llamada a messages.stream consume el siguiente "guion".
// Un guion: { texts?: string[], events?: object[], message?: object, error?: Error }
// modelsRetrieve (opcional): simula la API de modelos. Sin él, models.retrieve no
// existe y streamChat cae en la lista fija de modelos sin effort.
const crearClienteFalso = (guiones, { modelsRetrieve } = {}) => {
  const llamadas = [];
  const client = {
    ...(modelsRetrieve ? { models: { retrieve: modelsRetrieve } } : {}),
    messages: {
      stream: (params) => {
        // Copia del historial en el momento de la llamada (el array se sigue mutando).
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
            for (const ev of guion.events || []) listeners.streamEvent.forEach((cb) => cb(ev));
            for (const t of guion.texts || []) listeners.text.forEach((cb) => cb(t));
            if (guion.error) throw guion.error;
            return guion.message;
          },
        };
        return stream;
      },
    },
  };
  return { client, llamadas };
};

const msgTexto = (text) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text }] });
const errorSobrecarga = () =>
  new APIError(529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }, 'Overloaded', new Headers());

describe('ai.service streamChat (Claude)', () => {
  let esperas;

  beforeEach(() => {
    esperas = [];
    __testing.setSleep(async (ms) => {
      esperas.push(ms);
    });
  });

  afterEach(() => {
    __testing.setClient(null);
    __testing.resetEffortCache();
  });

  describe('effort según el modelo', () => {
    const correr = (opts) =>
      streamChat({ system: 's', messages: [{ role: 'user', content: 'hola' }], onChunk: () => {}, ...opts });

    it('manda effort "low" por defecto a Haiku 5.5', async () => {
      const { client, llamadas } = crearClienteFalso([{ message: msgTexto('ok') }]);
      __testing.setClient(client);
      await correr();
      expect(llamadas[0].model).to.equal('claude-haiku-5-5');
      expect(llamadas[0].output_config).to.deep.equal({ effort: 'low' });
    });

    it('no manda effort a modelos viejos que no lo soportan (si la API de modelos no responde)', async () => {
      for (const model of ['claude-haiku-4-5', 'claude-sonnet-4-5-20250929', 'claude-opus-4-1-20250805', 'claude-3-5-haiku-20241022']) {
        const { client, llamadas } = crearClienteFalso([{ message: msgTexto('ok') }]);
        __testing.setClient(client);
        await correr({ model });
        expect(llamadas[0], model).to.not.have.property('output_config');
      }
    });

    it('usa capabilities.effort de la API de modelos y lo consulta una sola vez por modelo', async () => {
      let consultas = 0;
      const modelsRetrieve = async () => {
        consultas += 1;
        return {
          capabilities: {
            effort: { supported: true, low: { supported: false }, medium: { supported: true }, high: { supported: true }, max: { supported: false }, xhigh: null },
          },
        };
      };
      const { client, llamadas } = crearClienteFalso(
        [{ message: msgTexto('a') }, { message: msgTexto('b') }, { message: msgTexto('c') }],
        { modelsRetrieve }
      );
      __testing.setClient(client);

      await correr({ model: 'modelo-x', effort: 'low' });
      await correr({ model: 'modelo-x', effort: 'low' });
      await correr({ model: 'modelo-x', effort: 'medium' });

      expect(llamadas[0]).to.not.have.property('output_config');
      expect(llamadas[1]).to.not.have.property('output_config');
      expect(llamadas[2].output_config).to.deep.equal({ effort: 'medium' });
      expect(consultas).to.equal(2); // low (cacheado en la 2da) + medium
    });

    it('no manda effort si la API de modelos dice que no lo soporta', async () => {
      const modelsRetrieve = async () => ({ capabilities: { effort: { supported: false } } });
      const { client, llamadas } = crearClienteFalso([{ message: msgTexto('ok') }], { modelsRetrieve });
      __testing.setClient(client);
      await correr({ model: 'claude-haiku-5-5' });
      expect(llamadas[0]).to.not.have.property('output_config');
    });
  });

  it('emite el texto en streaming y lo devuelve completo', async () => {
    const { client, llamadas } = crearClienteFalso([{ texts: ['Hola', ' Sebi'], message: msgTexto('Hola Sebi') }]);
    __testing.setClient(client);
    const chunks = [];

    const full = await streamChat({
      system: 'sys',
      messages: [{ role: 'user', content: 'hola' }],
      onChunk: (t) => chunks.push(t),
    });

    expect(full).to.equal('Hola Sebi');
    expect(chunks).to.deep.equal(['Hola', ' Sebi']);
    expect(llamadas).to.have.length(1);
    expect(llamadas[0].system).to.equal('sys');
    expect(llamadas[0].model).to.be.a('string');
    expect(llamadas[0]).to.not.have.property('tools');
  });

  it('descarta mensajes vacíos y los del asistente al inicio', async () => {
    const { client, llamadas } = crearClienteFalso([{ message: msgTexto('ok') }]);
    __testing.setClient(client);

    await streamChat({
      system: 's',
      messages: [
        { role: 'assistant', content: '¡Hola! ¿En qué te ayudo?' },
        { role: 'user', content: '   ' },
        { role: 'user', content: 'ventas del mes' },
      ],
      onChunk: () => {},
    });

    expect(llamadas[0].messages).to.deep.equal([{ role: 'user', content: 'ventas del mes' }]);
  });

  it('ejecuta varias herramientas y devuelve todos los resultados en un solo mensaje', async () => {
    const contenidoTools = [
      { type: 'tool_use', id: 't1', name: 'getDolar', input: {} },
      { type: 'tool_use', id: 't2', name: 'getClima', input: { ciudad: 'Rosario' } },
    ];
    const { client, llamadas } = crearClienteFalso([
      { message: { stop_reason: 'tool_use', content: contenidoTools } },
      { texts: ['Listo'], message: msgTexto('Listo') },
    ]);
    __testing.setClient(client);
    const ejecutadas = [];
    const iniciadas = [];

    const full = await streamChat({
      system: 's',
      messages: [{ role: 'user', content: 'dólar y clima' }],
      tools: [{ name: 'getDolar', description: 'd', input_schema: { type: 'object', properties: {} } }],
      executeTool: async (name, args) => {
        ejecutadas.push([name, args]);
        if (name === 'getClima') throw new Error('sin red');
        return { oficial: 1000 };
      },
      onChunk: () => {},
      onToolStart: (n) => iniciadas.push(n),
    });

    expect(full).to.equal('Listo');
    expect(ejecutadas).to.deep.equal([['getDolar', {}], ['getClima', { ciudad: 'Rosario' }]]);
    expect(iniciadas).to.deep.equal(['getDolar', 'getClima']);

    const segunda = llamadas[1].messages;
    expect(segunda).to.have.length(3);
    expect(segunda[1]).to.deep.equal({ role: 'assistant', content: contenidoTools });
    expect(segunda[2].role).to.equal('user');
    expect(segunda[2].content).to.deep.equal([
      { type: 'tool_result', tool_use_id: 't1', content: JSON.stringify({ oficial: 1000 }) },
      { type: 'tool_result', tool_use_id: 't2', content: JSON.stringify({ error: 'sin red' }), is_error: true },
    ]);
  });

  it('avisa del uso de herramientas de servidor (web_search) y continúa tras pause_turn', async () => {
    const pausado = {
      stop_reason: 'pause_turn',
      content: [{ type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'x' } }],
    };
    const { client, llamadas } = crearClienteFalso([
      {
        events: [{ type: 'content_block_start', index: 0, content_block: { type: 'server_tool_use', id: 's1', name: 'web_search' } }],
        message: pausado,
      },
      { texts: ['Encontré esto'], message: msgTexto('Encontré esto') },
    ]);
    __testing.setClient(client);
    const iniciadas = [];
    let ejecutoLocal = false;

    const full = await streamChat({
      system: 's',
      messages: [{ role: 'user', content: 'noticias' }],
      tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 3 }],
      executeTool: async () => {
        ejecutoLocal = true;
      },
      onChunk: () => {},
      onToolStart: (n) => iniciadas.push(n),
    });

    expect(full).to.equal('Encontré esto');
    expect(iniciadas).to.deep.equal(['web_search']);
    expect(ejecutoLocal).to.equal(false);
    expect(llamadas).to.have.length(2);
    expect(llamadas[1].messages[1]).to.deep.equal({ role: 'assistant', content: pausado.content });
  });

  it('reintenta ante 529 si todavía no se emitió texto', async () => {
    const { client, llamadas } = crearClienteFalso([
      { error: errorSobrecarga() },
      { error: errorSobrecarga() },
      { texts: ['ok'], message: msgTexto('ok') },
    ]);
    __testing.setClient(client);

    const full = await streamChat({ system: 's', messages: [{ role: 'user', content: 'hola' }], onChunk: () => {} });

    expect(full).to.equal('ok');
    expect(llamadas).to.have.length(3);
    expect(esperas).to.have.length(2);
  });

  it('no reintenta si ya se emitió texto (no duplica la respuesta)', async () => {
    const { client, llamadas } = crearClienteFalso([
      { texts: ['Hola a medi'], error: errorSobrecarga() },
      { texts: ['Hola a medias'], message: msgTexto('Hola a medias') },
    ]);
    __testing.setClient(client);
    const chunks = [];

    let error;
    try {
      await streamChat({ system: 's', messages: [{ role: 'user', content: 'hola' }], onChunk: (t) => chunks.push(t) });
    } catch (e) {
      error = e;
    }

    expect(error).to.be.instanceOf(APIError);
    expect(chunks).to.deep.equal(['Hola a medi']);
    expect(llamadas).to.have.length(1);
  });

  it('tras ejecutar herramientas, un 529 reintenta solo ese pedido (no repite las herramientas)', async () => {
    const { client, llamadas } = crearClienteFalso([
      { message: { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'crearTarea', input: { titulo: 'x' } }] } },
      { error: errorSobrecarga() },
      { texts: ['Tarea creada'], message: msgTexto('Tarea creada') },
    ]);
    __testing.setClient(client);
    let ejecuciones = 0;

    const full = await streamChat({
      system: 's',
      messages: [{ role: 'user', content: 'creá una tarea' }],
      executeTool: async () => {
        ejecuciones += 1;
        return { ok: true };
      },
      onChunk: () => {},
    });

    expect(full).to.equal('Tarea creada');
    expect(ejecuciones).to.equal(1);
    expect(llamadas).to.have.length(3);
  });

  it('no reintenta errores que no son transitorios (400)', async () => {
    const err400 = new BadRequestError(400, { type: 'error', error: { type: 'invalid_request_error', message: 'x' } }, 'x', new Headers());
    const { client, llamadas } = crearClienteFalso([{ error: err400 }]);
    __testing.setClient(client);

    let error;
    try {
      await streamChat({ system: 's', messages: [{ role: 'user', content: 'hola' }], onChunk: () => {} });
    } catch (e) {
      error = e;
    }

    expect(error).to.equal(err400);
    expect(llamadas).to.have.length(1);
    expect(esperas).to.have.length(0);
  });

  it('corta en MAX_TOOL_ROUNDS si el modelo sigue pidiendo herramientas', async () => {
    const pedido = { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't', name: 'getDolar', input: {} }] };
    const { client, llamadas } = crearClienteFalso(Array.from({ length: 10 }, () => ({ message: pedido })));
    __testing.setClient(client);

    await streamChat({
      system: 's',
      messages: [{ role: 'user', content: 'loop' }],
      executeTool: async () => ({}),
      onChunk: () => {},
    });

    expect(llamadas).to.have.length(5);
  });
});
