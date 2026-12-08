import { Module } from "@nestjs/common";
import { DatabaseService } from "./database/database.service.js";
import { HealthController } from "./health/health.controller.js";
import { ProviderConfig } from "./provider-config.js";
import { AuthService } from "./auth/auth.service.js";
import { ProviderService } from "./provider.service.js";
import { SchedulesService } from "./schedules/schedules.service.js";
import { CatalogController } from "./catalog/catalog.controller.js";
import { DoctorsController } from "./doctors/doctors.controller.js";
import { SchedulesController } from "./schedules/schedules.controller.js";
import { DoctorAccountController } from "./doctors/doctor-account.controller.js";

@Module({
  controllers: [
    HealthController,
    CatalogController,
    DoctorsController,
    SchedulesController,
    DoctorAccountController,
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
