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
export class DoctorsController {
  constructor(private readonly provider: ProviderService) {}

  @Get("doctor-assignments")
  @HttpCode(200)
  listDoctorAssignments(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "listDoctorAssignments",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Post("doctor-assignments")
  @HttpCode(201)
  createDoctorAssignment(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "createDoctorAssignment",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Get("doctors")
  @HttpCode(200)
  listDoctors(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "listDoctors",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Post("doctors")
  @HttpCode(201)
  createDoctor(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "createDoctor",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Get("doctors/me")
  @HttpCode(200)
  getMyDoctorProfile(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "getMyDoctorProfile",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Patch("doctors/me")
  @HttpCode(200)
  updateMyDoctorProfile(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "updateMyDoctorProfile",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Delete("doctor-assignments/:doctorAssignmentId")
  @HttpCode(204)
  deleteDoctorAssignment(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "deleteDoctorAssignment",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Get("doctor-assignments/:doctorAssignmentId")
  @HttpCode(200)
  getDoctorAssignment(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "getDoctorAssignment",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Patch("doctor-assignments/:doctorAssignmentId")
  @HttpCode(200)
  updateDoctorAssignment(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "updateDoctorAssignment",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Get("doctors/:doctorId")
  @HttpCode(200)
  getDoctor(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "getDoctor",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Patch("doctors/:doctorId")
  @HttpCode(200)
  updateDoctor(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "updateDoctor",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Get("doctors/:doctorId/specialties")
  @HttpCode(200)
  listDoctorSpecialties(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "listDoctorSpecialties",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Put("doctors/:doctorId/specialties")
  @HttpCode(200)
  replaceDoctorSpecialties(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "replaceDoctorSpecialties",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }

  @Patch("doctors/:doctorId/status")
  @HttpCode(200)
  changeDoctorStatus(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.provider.execute(
      "changeDoctorStatus",
      request,
      String(response.getHeader("X-Correlation-Id")),
    );
  }
}
