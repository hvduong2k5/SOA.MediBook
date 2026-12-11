import { Module } from "@nestjs/common";
import { DatabaseService } from "./database/database.service.js";
import { HealthController } from "./health/health.controller.js";
import { ProviderConfig } from "./provider-config.js";
import { AuthService } from "./auth/auth.service.js";
import { ProviderService } from "./provider.service.js";
import { SchedulesService } from "./schedules/schedules.service.js";
import { CatalogController } from "./catalog/catalog.controller.js";
import { DoctorsController } from "./doctors/doctors.controller.js";
import { InternalDoctorsController } from "./doctors/internal-doctors.controller.js";
import { SchedulesController } from "./schedules/schedules.controller.js";

@Module({
  controllers: [
    HealthController,
    CatalogController,
    DoctorsController,
    InternalDoctorsController,
    SchedulesController,
  ],
  providers: [
    DatabaseService,
    ProviderConfig,
    AuthService,
    ProviderService,
    SchedulesService,
  ],
})
export class AppModule {}
