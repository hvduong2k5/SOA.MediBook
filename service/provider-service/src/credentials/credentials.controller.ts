import { Controller, Get, Post, Patch, HttpCode, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { CredentialsService } from "./credentials.service.js";

@Controller("api/v1/provider/credentials")
export class CredentialsController {
  constructor(private readonly credentials: CredentialsService) {}

  private execute(id: string, request: Request, response: Response) {
    response.setHeader("Cache-Control", "no-store");
    return this.credentials.execute(id, request, String(response.getHeader("X-Correlation-Id")));
  }
  @Get()
  @HttpCode(200)
  list(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    return this.execute("listCredentials", request, response);
  }
  @Post()
  @HttpCode(201)
  create(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    return this.execute("createCredential", request, response);
  }
  @Get(":credentialId")
  @HttpCode(200)
  get(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    return this.execute("getCredential", request, response);
  }
  @Patch(":credentialId")
  @HttpCode(200)
  update(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    return this.execute("updateCredential", request, response);
  }
  @Post(":credentialId/verify")
  @HttpCode(200)
  verify(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    return this.execute("verifyCredential", request, response);
  }
  @Get(":credentialId/verifications")
  @HttpCode(200)
  history(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    return this.execute("listCredentialVerifications", request, response);
  }
  @Post(":credentialId/document-uploads")
  @HttpCode(201)
  upload(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    return this.execute("createCredentialDocumentUpload", request, response);
  }
  @Post(":credentialId/documents/:documentId/complete")
  @HttpCode(200)
  complete(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    return this.execute("completeCredentialDocument", request, response);
  }
  @Get(":credentialId/documents/:documentId/download")
  @HttpCode(200)
  download(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    return this.execute("getCredentialDocumentDownload", request, response);
  }
}
