import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module.js";
import { ProviderConfig } from "./provider-config.js";
import { ApiErrorFilter, correlationId } from "./http.js";
import type { Request, Response, NextFunction } from "express";

const app = await NestFactory.create(AppModule);
const config = app.get(ProviderConfig);

app.use((request: Request, response: Response, next: NextFunction) => {
  response.setHeader("X-Correlation-Id", correlationId(request));
  next();
});
app.useGlobalFilters(new ApiErrorFilter());
app.enableShutdownHooks();
await app.listen(config.port, config.host);
