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

## Conectarlo a Meta

Las apps de Meta nuevas ya no ofrecen "Configuración de la API con inicio de sesión con Instagram":
se usa **"API setup with Unified login"** (graph.facebook.com). El bot soporta los dos modos y elige
por `INSTAGRAM_ACCOUNT_ID`: si está, Unified login; si no, Instagram Login (apps viejas).

1. La cuenta de Instagram de El Portal tiene que ser **profesional** y estar en el portfolio comercial de la app.
2. En la app (Meta for Developers) > API de Instagram > **API setup with Unified login** > Crear nueva configuración:
   - Activo: la cuenta de Instagram de El Portal.
   - Permisos mínimos: `instagram_basic` e `instagram_manage_messages`. Nada de anuncios, comentarios ni publicación.
   - Generar el token de usuario del sistema (no vence) → `INSTAGRAM_ACCESS_TOKEN`. No pegarlo en chats.
3. El id de la cuenta profesional de Instagram (solo números) → `INSTAGRAM_ACCOUNT_ID`.
   Suele aparecer en la misma pantalla junto a la cuenta; también es el `entry[].id` de los webhooks.
4. Configuración de la app > Básica > **Secreto de la app** → `META_APP_SECRET` (con eso Meta firma los webhooks).
5. Webhooks (producto Webhooks, objeto **Instagram**): URL `https://<DOMAIN>/api/bot/instagram/webhook`,
   verify token = `META_VERIFY_TOKEN`, y suscribir el campo `messages`. La URL no cambia.
6. Cargar las variables en `deploy/.env.production`, reiniciar `api` y dejar `INSTAGRAM_MODO_PRUEBA=true`
   para la primera prueba (el bot procesa pero no manda nada). Después prender el bot y el canal
   Instagram en Configuración y sacar el modo prueba.

Como la cuenta es propia, alcanza con el acceso estándar de Meta (no hace falta App Review).
Si Meta no entrega los mensajes, en la app de Instagram: Configuración > Mensajes > Herramientas
conectadas > permitir el acceso a los mensajes.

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
