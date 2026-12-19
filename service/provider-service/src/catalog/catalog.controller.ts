import {
  Controller,
  Get,
  Post,
  Patch,
  Put,
  Delete,
  HttpCode,
  Req,
  Res,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { ProviderService } from "../provider.service.js";

@Controller("api/v1/provider")
export class CatalogController {
  constructor(private readonly provider: ProviderService) {}

  @Get("audit-logs")
  @HttpCode(200)
  listProviderAuditLogs(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "listProviderAuditLogs",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Get("branches")
  @HttpCode(200)
  listBranches(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "listBranches",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Post("branches")
  @HttpCode(201)
  createBranch(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "createBranch",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Get("holidays")
  @HttpCode(200)
  listHolidays(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "listHolidays",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Post("holidays")
  @HttpCode(201)
  createHoliday(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "createHoliday",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Get("hospitals")
  @HttpCode(200)
  listHospitals(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "listHospitals",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Post("hospitals")
  @HttpCode(201)
  createHospital(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "createHospital",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Get("medical-services")
  @HttpCode(200)
  listMedicalServices(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "listMedicalServices",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Post("medical-services")
  @HttpCode(201)
  createMedicalService(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "createMedicalService",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Get("rooms")
  @HttpCode(200)
  listRooms(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "listRooms",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Post("rooms")
  @HttpCode(201)
  createRoom(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "createRoom",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Get("service-prices")
  @HttpCode(200)
  listServicePrices(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "listServicePrices",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Post("service-prices")
  @HttpCode(201)
  createServicePrice(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "createServicePrice",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Get("specialties")
  @HttpCode(200)
  listSpecialties(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "listSpecialties",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Post("specialties")
  @HttpCode(201)
  createSpecialty(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "createSpecialty",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Get("branches/:branchId")
  @HttpCode(200)
  getBranch(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "getBranch",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Patch("branches/:branchId")
  @HttpCode(200)
  updateBranch(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "updateBranch",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Patch("branches/:branchId/status")
  @HttpCode(200)
  changeBranchStatus(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "changeBranchStatus",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Delete("holidays/:holidayId")
  @HttpCode(204)
  deleteHoliday(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "deleteHoliday",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Get("holidays/:holidayId")
  @HttpCode(200)
  getHoliday(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "getHoliday",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Patch("holidays/:holidayId")
  @HttpCode(200)
  updateHoliday(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "updateHoliday",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Get("hospitals/:hospitalId")
  @HttpCode(200)
  getHospital(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "getHospital",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Patch("hospitals/:hospitalId")
  @HttpCode(200)
  updateHospital(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "updateHospital",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Patch("hospitals/:hospitalId/status")
  @HttpCode(200)
  changeHospitalStatus(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "changeHospitalStatus",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Get("medical-services/:medicalServiceId")
  @HttpCode(200)
  getMedicalService(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "getMedicalService",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Patch("medical-services/:medicalServiceId")
  @HttpCode(200)
  updateMedicalService(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "updateMedicalService",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Patch("medical-services/:medicalServiceId/status")
  @HttpCode(200)
  changeMedicalServiceStatus(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "changeMedicalServiceStatus",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Get("rooms/:roomId")
  @HttpCode(200)
  getRoom(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "getRoom",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Patch("rooms/:roomId")
  @HttpCode(200)
  updateRoom(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "updateRoom",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Patch("rooms/:roomId/status")
  @HttpCode(200)
  changeRoomStatus(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "changeRoomStatus",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Delete("service-prices/:servicePriceId")
  @HttpCode(204)
  deleteServicePrice(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "deleteServicePrice",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Get("service-prices/:servicePriceId")
  @HttpCode(200)
  getServicePrice(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "getServicePrice",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Patch("service-prices/:servicePriceId")
  @HttpCode(200)
  updateServicePrice(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "updateServicePrice",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Get("specialties/:specialtyId")
  @HttpCode(200)
  getSpecialty(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "getSpecialty",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Patch("specialties/:specialtyId")
  @HttpCode(200)
  updateSpecialty(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "updateSpecialty",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Patch("specialties/:specialtyId/status")
  @HttpCode(200)
  changeSpecialtyStatus(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "changeSpecialtyStatus",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }
}
