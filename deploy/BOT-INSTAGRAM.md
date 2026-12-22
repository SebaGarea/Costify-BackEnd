# Bot de ventas por Instagram

El bot contesta los mensajes directos de Instagram de El Portal con IA (Claude Haiku), usando el
catálogo y la información pública del negocio. **Arranca apagado**: no responde nada hasta que se
prenda en Configuración (interruptor general + canal Instagram) y estén cargadas las variables de Meta.

## Cómo funciona

1. Meta manda cada mensaje al webhook `POST /api/bot/instagram/webhook` (firmado con el app secret).
2. Costify verifica la firma, responde 200 enseguida y procesa el mensaje aparte.
3. El bot decide (reglas fijas primero, IA después) y responde por la API de Instagram.
   Las respuestas se cortan en partes de hasta 1000 bytes (límite de Meta) y se reintentan si Meta falla.
4. Si el bot deriva (pide una persona, quiere comprar, reclamo, audio, falla la IA o el envío),
   la conversación queda en manos de una persona y, si está configurado, llega un **aviso por mail**.
   La charla sigue en Instagram: se responde desde la app de Instagram.
5. Si alguien responde desde la app de Instagram, Costify lo detecta (eco de Meta) y pausa el bot
   en esa conversación. Vuelve solo al bot a las 12 h sin actividad de una persona.

Endpoints de la bandeja (solo admin): `GET /api/bot/conversaciones`, `GET /api/bot/conversaciones/:id`,
`POST /api/bot/conversaciones/:id/devolver-al-bot`, `POST /api/bot/conversaciones/:id/pasar-a-humano`.

## Probar en local (sin Meta)

```bash
docker compose -f docker-compose.local.yml up -d --build
docker compose -f docker-compose.local.yml run --rm api node scripts/seed-demo.js
docker compose -f docker-compose.local.yml run --rm -e ANTHROPIC_API_KEY=tu-clave api \
  node scripts/probar-bot-local.js "¿Cuánto sale la mesa ratona?"
```

Repetí con otro mensaje y el mismo `--cliente=nombre` para seguir la charla. No manda nada a
Instagram ni avisos. También existe `POST /api/bot/instagram/prueba` (admin) con `{ "texto": "..." }`,
que hace lo mismo contra el servidor y respeta los interruptores del bot.

## Conectarlo a Meta (cuando se decida subirlo)

1. La cuenta de Instagram de El Portal tiene que ser **profesional** (empresa o creador).
2. En developers.facebook.com: crear una app tipo **Business** y agregar el producto **Instagram**,
   "API setup with Instagram login".
3. Agregar la cuenta de Instagram y generar el token con `instagram_business_basic` e
   `instagram_business_manage_messages`. El token de larga duración dura 60 días: hay que renovarlo.
4. Webhook: URL `https://<DOMAIN>/api/bot/instagram/webhook`, verify token = el valor de
   `META_VERIFY_TOKEN`, y suscribir el campo `messages`.
5. En `deploy/.env.production`: `META_APP_SECRET` (el app secret de Instagram que muestra esa misma
   pantalla), `META_VERIFY_TOKEN`, `INSTAGRAM_ACCESS_TOKEN`. Para arrancar con cuidado, dejar
   `INSTAGRAM_MODO_PRUEBA=true` un día y mirar los logs.
6. Reiniciar `api` y prender el bot y el canal Instagram en Configuración.

Como la cuenta es propia, alcanza con el acceso estándar de Meta (no hace falta App Review).

## Aviso de derivación

- **Mail (recomendado ahora):** `AVISO_DERIVACION_CANAL=email`, `AVISO_EMAIL_PARA=tu@mail` y el SMTP
  de `EMAIL_*` que ya usa Costify.
- **WhatsApp (en stand-by):** `AVISO_DERIVACION_CANAL=whatsapp` con WhatsApp Cloud API: un número del
  negocio registrado en la plataforma (`WHATSAPP_PHONE_NUMBER_ID`), su token (`WHATSAPP_ACCESS_TOKEN`),
  a quién avisar (`AVISO_WHATSAPP_NUMERO`) y una plantilla de categoría utilidad aprobada por Meta
  (`AVISO_WHATSAPP_PLANTILLA`) con 4 variables: quién, canal, motivo/resumen y link. Meta cobra por
  mensaje de plantilla.

## Verificar la IA en el servidor

```bash
docker compose -f docker-compose.prod.yml exec api node scripts/verificar-ia.js
```

Dice si `ANTHROPIC_API_KEY` está cargada y si Anthropic la acepta (sin mostrar la clave).
