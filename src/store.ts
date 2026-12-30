/*
 * Key-value store for room bookmarks. Values are plain text.
 *
 * With AWS_REGION and BUCKET_NAME set, each key is an S3 object. Without them,
 * each key is a file in DATA_DIR (default ./data).
 */

import fs from "fs/promises";
import path from "path";
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  ListObjectsV2CommandOutput,
} from "@aws-sdk/client-s3";
import { config } from "dotenv";

config();

const REGION: string | undefined = process.env.AWS_REGION;
const BUCKET_NAME: string | undefined = process.env.BUCKET_NAME;
const DATA_DIR = path.resolve(process.env.DATA_DIR || "data");

const COUNT_KEY = "_bookmark_count";

// Most rooms are stored as a short recipe. A room that someone typed in full
// is up to 1.3 MB, so only the most recent of those are kept.
const LARGE_VALUE = 100_000;
const MAX_LARGE_FILES = 200;

const s3 = REGION && BUCKET_NAME ? new S3Client({ region: REGION }) : undefined;

const cache = new Map<string, string>();

function addToCache(key: string, value: string): void {
  if (key === COUNT_KEY) return;
  cache.delete(key);
  cache.set(key, value);
  if (cache.size > 20) cache.delete(cache.keys().next().value as string);
}

const fileOf = (key: string) => path.join(DATA_DIR, encodeURIComponent(key));

async function removeOldLargeFiles(): Promise<void> {
  const large: { file: string; time: number }[] = [];
  for (const name of await fs.readdir(DATA_DIR)) {
    const file = path.join(DATA_DIR, name);
    const stat = await fs.stat(file).catch(() => undefined);
    if (stat && stat.size >= LARGE_VALUE)
      large.push({ file, time: stat.mtimeMs });
  }
  large.sort((a, b) => b.time - a.time);
  for (const { file } of large.slice(MAX_LARGE_FILES))
    await fs.rm(file, { force: true });
}

/**
 * Store a key-value pair
 */
export async function putKeyValue(key: string, value: string): Promise<void> {
  addToCache(key, value);

  if (s3) {
    await s3.send(
      new PutObjectCommand({
        Bucket: BUCKET_NAME,
        Key: key,
        Body: value,
        ContentType: "text/plain",
      })
    );
    return;
  }

  await fs.mkdir(DATA_DIR, { recursive: true });
  const file = fileOf(key);
  const temporary = `${file}.${process.pid}.${Math.random()
    .toString(36)
    .slice(2)}.tmp`;
  await fs.writeFile(temporary, value);
  await fs.rename(temporary, file);
  if (value.length >= LARGE_VALUE) await removeOldLargeFiles();
}

/**
 * Retrieve a value by key, or undefined if the key does not exist
 */
export async function getKeyValue(key: string): Promise<string | undefined> {
  const cached = cache.get(key);
  if (cached !== undefined) return cached;

  let value: string | undefined;
  if (s3) {
    try {
      const response = await s3.send(
        new GetObjectCommand({ Bucket: BUCKET_NAME, Key: key })
      );
      value = await response.Body?.transformToString("utf-8");
    } catch (e: any) {
      if (e?.name !== "NoSuchKey") throw e;
    }
  } else {
    try {
      value = await fs.readFile(fileOf(key), "utf-8");
    } catch (e: any) {
      if (e?.code !== "ENOENT") throw e;
    }
  }

  if (value !== undefined) addToCache(key, value);
  return value;
}

/**
 * Count the rooms in the store
 */
export async function countObjects(): Promise<number> {
  if (!s3) {
    const names = await fs.readdir(DATA_DIR).catch(() => [] as string[]);
    return names.filter((name) => name.startsWith(encodeURIComponent("@")))
      .length;
  }

  let isTruncated = true;
  let continuationToken: string | undefined = undefined;
  let totalCount = 0;

  while (isTruncated) {
    const response: ListObjectsV2CommandOutput = await s3.send(
      new ListObjectsV2Command({
        Bucket: BUCKET_NAME,
        ContinuationToken: continuationToken,
      })
    );
    const count = response.KeyCount ?? 0;
    totalCount += count;
    isTruncated = response.IsTruncated ?? false;
    continuationToken = response.NextContinuationToken;
  }

  return totalCount;
}
