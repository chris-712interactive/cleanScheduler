'use client';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const tooLarge = /body exceeded|bodysizelimit|request body/i.test(error.message);
  return (
    <html lang="en">
      <body>
        <main>
          <h1>Something went wrong</h1>
          <p>
            {tooLarge
              ? 'That upload is too large. Choose a smaller JPG, PNG, or WebP and try again.'
              : 'This page hit a problem and stopped. If you were uploading a photo, try a smaller image.'}
          </p>
          <button type="button" onClick={() => reset()}>
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
