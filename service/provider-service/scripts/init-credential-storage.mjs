import { S3Client, CreateBucketCommand, PutBucketVersioningCommand, GetBucketVersioningCommand } from "@aws-sdk/client-s3";

const endpoint = process.env.PROVIDER_STORAGE_ENDPOINT;
const Bucket = process.env.PROVIDER_STORAGE_BUCKET;
const accessKeyId = process.env.PROVIDER_STORAGE_ACCESS_KEY;
const secretAccessKey = process.env.PROVIDER_STORAGE_SECRET_KEY;
if (!endpoint || !Bucket || !accessKeyId || !secretAccessKey)
  throw new Error("Set PROVIDER_STORAGE_ENDPOINT/BUCKET/ACCESS_KEY/SECRET_KEY before provisioning storage");
const url = URL.parse(endpoint);
if (!url || (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))))
  throw new Error("Use HTTPS outside localhost");
const region = process.env.PROVIDER_STORAGE_REGION || "us-east-1";
const client = new S3Client({ endpoint, region, forcePathStyle: true, maxAttempts: 1,
  credentials: { accessKeyId, secretAccessKey }, requestChecksumCalculation: "WHEN_REQUIRED" });
try {
  try {
    await client.send(new CreateBucketCommand({ Bucket,
      ...(region === "us-east-1" ? {} : { CreateBucketConfiguration: { LocationConstraint: region } }),
    }), { abortSignal: AbortSignal.timeout(5000) });
  } catch (error) {
    if (!['BucketAlreadyOwnedByYou', 'BucketAlreadyExists'].includes(error.name)) throw error;
  }
  await client.send(new PutBucketVersioningCommand({ Bucket, VersioningConfiguration: { Status: "Enabled" } }), { abortSignal: AbortSignal.timeout(5000) });
  const versioning = await client.send(new GetBucketVersioningCommand({ Bucket }), { abortSignal: AbortSignal.timeout(5000) });
  if (versioning.Status !== "Enabled") throw new Error("Bucket versioning is not enabled");
  console.log("Credential storage bucket is ready with versioning; keep it private and configure production public-access blocking separately.");
} finally { client.destroy(); }
