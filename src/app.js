import express from "express";
import mongoose from "mongoose";
import passport from "passport";
import helmet from "helmet";
import { iniciarPassport, config } from "./config/index.js";
import cors from "cors";
import { setupSwagger } from "./docs/swagger.js";

import {
  materiasPrimasRouter,
  plantillaCostoRouter,
  productoRouter,
  ventasRouter,
  userRouter,
  listaCompraRouter,
  tareasRouter,
  perfilesPinturaRouter,
  configuracionRouter,
  eventoCalendarioRouter,
  chatRouter,
  cajaRouter,
  botRouter,
} from "./routes/index.js";

import { errorHandler } from "./middlewares/error.handler.js";
import logger from "./config/logger.js";
import { mercadoPagoService } from "./services/mercadopago.service.js";
import { iniciarBarridoVueltaAlBot } from "./services/conversaciones.service.js";
import { avisarSiSecretoDebil } from "./services/authTokens.service.js";

const app = express();

// La API está detrás de Caddy: la IP real del cliente viene en X-Forwarded-For
// (sin esto, el límite de intentos de login sería uno solo para todos).
app.set("trust proxy", 1);
app.disable("x-powered-by");

// El webhook de Meta se firma sobre el cuerpo crudo: se guarda solo para /api/bot/.
app.use(
  express.json({
    verify: (req, _res, buf) => {
      if (req.originalUrl?.startsWith("/api/bot/")) req.rawBody = buf;
    },
  })
);
app.use(express.urlencoded({ extended: true }));

app.use(helmet({
  contentSecurityPolicy: false,
}));

iniciarPassport();
app.use(passport.initialize());

app.use("/uploads", express.static("uploads"));


const allowedOrigins = process.env.CORS_ORIGINS?.split(",") ?? ["http://localhost:5173"];
app.use(cors({ origin: allowedOrigins }));


app.use("/api/materiasPrimas", materiasPrimasRouter);
app.use("/api/plantillas", plantillaCostoRouter);
app.use("/api/productos", productoRouter);
app.use("/api/ventas", ventasRouter);
app.use("/api/usuarios", userRouter);
app.use("/api/lista-compras", listaCompraRouter);
app.use("/api/tareas", tareasRouter);
app.use("/api/perfilesPintura", perfilesPinturaRouter);
app.use("/api/configuracion", configuracionRouter);
app.use("/api/eventos-calendario", eventoCalendarioRouter);
app.use("/api/chat", chatRouter);
app.use("/api/caja", cajaRouter);
app.use("/api/bot", botRouter);

app.get("/health", (_req, res) => res.json({ status: "ok", timestamp: new Date() }));

setupSwagger(app);
app.use(errorHandler);

export const startServer = async () => {
  try {
    await mongoose.connect(config.MONGO_URL, {
      dbName: config.DB_NAME,
    });
    logger.info("Conexión a DB establecida");
    avisarSiSecretoDebil();

    const server = app.listen(config.PORT, () => {
      logger.info(`Server escuchando en puerto ${config.PORT}`);
    });

    // Importa los movimientos de Mercado Pago a la Caja (solo si hay token).
    mercadoPagoService.iniciarSincronizacionPeriodica();

    // Devuelve al bot las conversaciones que una persona dejó sin responder (BOT_HORAS_VOLVER_AL_BOT, 24 h).
    iniciarBarridoVueltaAlBot();

    return server;
  } catch (err) {
    logger.error(`Error al conectarse con el servidor de BD: ${err.message}`);
    process.exit(1);
  }
};

const shutdown = async (signal) => {
  logger.info(`Señal ${signal} recibida. Cerrando servidor...`);
  await mongoose.connection.close();
  process.exit(0);
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

export default app;
