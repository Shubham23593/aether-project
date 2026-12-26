import fs from "node:fs/promises";
import path from "node:path";
import { documentUploadDirectory } from "../middleware/upload.middleware.js";

/**
 * Storage abstraction keeping local disk as default for development
 * while providing an explicit extension point for S3-compatible object storage.
 */
export interface DocumentStorageAdapter {
  readonly provider: "local" | "s3";
  readBytes(storageName: string): Promise<Buffer>;
  deleteFile(storageName: string): Promise<void>;
  localPath(storageName: string): string;
}

const localAdapter: DocumentStorageAdapter = {
  provider: "local",
  localPath(storageName: string) {
    return path.join(documentUploadDirectory, path.basename(storageName));
  },
  async readBytes(storageName: string) {
    return fs.readFile(this.localPath(storageName));
  },
  async deleteFile(storageName: string) {
    await fs.unlink(this.localPath(storageName)).catch(() => undefined);
  }
};

export function getDocumentStorage(): DocumentStorageAdapter {
  if (process.env.STORAGE_PROVIDER === "s3") {
    throw new Error(
      "S3 storage adapter requires installing @aws-sdk/client-s3 and configuring S3_BUCKET/S3_REGION. Use STORAGE_PROVIDER=local for local storage."
    );
  }
  return localAdapter;
}
