import assert from "node:assert/strict";
import { z } from "zod";
import type { Check } from "../checks";
import type { Call } from "../dashboard";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==",
  "base64",
);
/** A space and an accent, which a host could decode twice or not at all. */
const FILE_NAME = "red é.png";

const Folder = z.object({ id: z.string() });
const Upload = z.object({
  uploadUrl: z.string(),
  resourceKey: z.string(),
  headers: z.record(z.string(), z.string()),
});
const Confirmed = z.object({
  asset: z.object({ name: z.string(), size: z.number(), url: z.string() }),
});

export const MEDIA_CHECKS: Check[] = [
  {
    name: "media: stores the bytes uploaded, and shows them to a member who may, until the folder is public",
    async run(dashboard) {
      const post = (path: string, call: Call) =>
        dashboard.as("owner", `/api/media/${path}`, {
          method: "POST",
          ...call,
        });
      const folder = await post("folders", { body: { name: "Photos" } });
      const { id: folderId } = Folder.parse(folder.body);
      const file = { folderId, filename: FILE_NAME };
      const presigned = await post("upload/presign", {
        body: { ...file, size: PNG.length, mimetype: "image/png" },
      });
      const { uploadUrl, resourceKey, headers } = Upload.parse(presigned.body);
      const sent = await fetch(uploadUrl, {
        method: "PUT",
        headers,
        body: PNG,
      });
      assert.equal(sent.status, 200);
      const confirmed = await post("upload/confirm", {
        body: { ...file, resourceKey },
      });
      const { asset } = Confirmed.parse(confirmed.body);
      assert.deepEqual([asset.name, asset.size], [FILE_NAME, PNG.length]);

      assert.equal((await dashboard.call(asset.url)).status, 401);
      assert.equal((await dashboard.as("outsider", asset.url)).status, 403);
      assert.equal((await dashboard.as("owner", asset.url)).status, 200);
      const visibility = { body: { visibility: "public" } };
      await post(`folders/${folderId}/visibility`, visibility);
      const shown = await dashboard.send(asset.url);
      assert.deepEqual(Buffer.from(await shown.arrayBuffer()), PNG);
    },
  },
  {
    name: "media: refuses the folder of a member without the permission",
    async run(dashboard) {
      const folder = await dashboard.as("outsider", "/api/media/folders", {
        method: "POST",
        body: { name: "Mine" },
      });
      assert.equal(folder.status, 403);
    },
  },
];
