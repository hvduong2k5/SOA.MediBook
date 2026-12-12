import { Injectable } from "@nestjs/common";
import type { OnApplicationShutdown } from "@nestjs/common";
import { S3Client, GetBucketVersioningCommand, PutObjectCommand, HeadObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { ApiError } from "../http.js";

@Injectable()
export class CredentialStorageService implements OnApplicationShutdown {
  private client?: S3Client;
  private readonly bucket = process.env.PROVIDER_STORAGE_BUCKET;

  constructor() {
    const endpoint = process.env.PROVIDER_STORAGE_ENDPOINT;
    const accessKeyId = process.env.PROVIDER_STORAGE_ACCESS_KEY;
    const secretAccessKey = process.env.PROVIDER_STORAGE_SECRET_KEY;
    if (endpoint && accessKeyId && secretAccessKey && this.bucket) {
      const url = URL.parse(endpoint);
      if (!url || (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))))
        throw new Error("Credential storage endpoint must use HTTPS outside localhost");
      if (url.username || url.password || url.search || url.hash)
        throw new Error("Invalid credential storage endpoint");
      this.client = new S3Client({ endpoint, region: process.env.PROVIDER_STORAGE_REGION || "us-east-1",
        forcePathStyle: true, credentials: { accessKeyId, secretAccessKey }, maxAttempts: 1,
        requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED" });
    }
  }

  private configured(): S3Client {
    if (!this.client) throw new ApiError(503, "CREDENTIAL_STORAGE_UNAVAILABLE", "Credential storage is not configured");
    return this.client;
  }

  async upload(key: string, contentType: string, size: number, sha256: string) {
    const client = this.configured();
    try {
      const versioning = await client.send(new GetBucketVersioningCommand({ Bucket: this.bucket }), { abortSignal: AbortSignal.timeout(2000) });
      if (versioning.Status !== "Enabled") throw new Error("Versioning required");
      const checksum = Buffer.from(sha256, "hex").toString("base64");
      const uploadUrl = await getSignedUrl(client, new PutObjectCommand({ Bucket: this.bucket, Key: key,
        ContentType: contentType, ContentLength: size, ChecksumSHA256: checksum }),
      { expiresIn: 300, signableHeaders: new Set(["content-type"]), unhoistableHeaders: new Set(["x-amz-checksum-sha256"]) });
      return { uploadUrl, expiresAt: new Date(Date.now() + 300000).toISOString(),
        requiredHeaders: { "content-type": contentType, "x-amz-checksum-sha256": checksum } };
    } catch { throw new ApiError(503, "CREDENTIAL_STORAGE_UNAVAILABLE", "Private versioned storage is unavailable"); }
  }

  async inspect(key: string, contentType: string, size: number, sha256: string) {
    const client = this.configured();
    try {
      const result = await client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key, ChecksumMode: "ENABLED" }), { abortSignal: AbortSignal.timeout(2000) });
      if (!result.VersionId || result.VersionId === "null")
        throw new ApiError(503, "CREDENTIAL_STORAGE_UNAVAILABLE", "Object versioning is required");
      if (result.ContentLength !== size || result.ContentType !== contentType || result.ChecksumSHA256 !== Buffer.from(sha256, "hex").toString("base64"))
        throw new ApiError(422, "CREDENTIAL_DOCUMENT_MISMATCH", "Uploaded document does not match the declared metadata");
      return result.VersionId;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404)
        throw new ApiError(422, "CREDENTIAL_DOCUMENT_MISSING", "Upload the document before completing it");
      throw new ApiError(503, "CREDENTIAL_STORAGE_UNAVAILABLE", "Credential storage is unavailable");
    }
  }

  async download(key: string, versionId: string) {
    try {
      const downloadUrl = await getSignedUrl(this.configured(), new GetObjectCommand({ Bucket: this.bucket, Key: key,
        VersionId: versionId, ResponseContentDisposition: 'attachment; filename="credential-document"' }), { expiresIn: 60 });
      return { downloadUrl, expiresAt: new Date(Date.now() + 60000).toISOString() };
    } catch { throw new ApiError(503, "CREDENTIAL_STORAGE_UNAVAILABLE", "Credential storage is unavailable"); }
  }

  onApplicationShutdown() { this.client?.destroy(); }
}
