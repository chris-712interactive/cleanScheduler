# Image uploads

Workspace logos, profile photos, team photos, visit proof photos, and instant-booking photos share one resize path. A bad file returns an inline message. It does not replace the page with the default Next.js error screen.

## Why some JPEGs failed

Sharp’s default pixel cap is about 268 megapixels. A JPEG can be under the 2MB logo limit, or the 10MB profile-photo limit, and still be larger than that. `metadata()` and `resize()` then throw `Input image exceeds pixel limit` before libvips can shrink the file while decoding. Profile and team uploads caught that and showed the raw Sharp text. Logos were stored unchanged, and the browser decoded the full bitmap in the settings preview, which can kill the tab.

Proof photos were decoded in the page with a canvas. The same kind of JPEG was decoded at full size before it was scaled. Booking photos trusted the browser-reported type and stored the original bytes. A server action whose multipart body passes the 12mb limit throws outside the action, and the app had no `error.tsx`, so that failure was the default crash screen.

Logo uploads also trusted `file.type`. A JPEG reported as `image/jpg`, or with an empty type, was refused. CMYK JPEGs often do not decode in the browser; they do re-encode on the server.

## Replacement showing the old file

Logos are stored at `{tenantId}/logo.{ext}` and profile photos at `{tenantId}/{userId}.webp`, with upsert. `getPublicUrl` is the same string after a same-type replacement, and the storage cache kept serving the previous bytes. The settings preview did not change `src`, so the browser did not ask again. A new extension changed the URL, and the previous object was left in the bucket.

The stored public URL now includes `?v={timestamp}`, and the upload sets `cacheControl` to `0` for those two buckets. After a successful upload the preview `src` is the new URL. Other extensions for that logo or avatar are removed after the new object is saved.

Proof and booking photos already use a new object id for each file. Those are re-encoded to a bounded JPEG before they are stored, so a later `<img>` is not the original multi-megapixel file.

## Where

- Byte checks, cache version, and sibling paths: `lib/images/imageFiles.ts`
- Sharp resize: `lib/images/prepareUploadedImage.ts` (`limitInputPixels: false` only after the header says a JPEG or WebP is within 500 megapixels; PNG and GIF above 40 megapixels are refused without a full decode)
- Logo: `app/tenant/settings/business/businessActions.ts`
- Own photo and team photo: `app/tenant/settings/profileActions.ts`, `app/tenant/employees/employeeMemberActions.ts`
- Proof and booking: `lib/visits/visitProofPhotos.ts`, `lib/booking/bookingSizeRecord.ts`
- Browser proof photos skip decode above 20 megapixels and do not preview those files: `lib/images/clientImageCompress.ts`
- Backup page when a server action still throws: `app/error.tsx`

No migration. Bucket limits are unchanged.
