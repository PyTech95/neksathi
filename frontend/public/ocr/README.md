# Number-plate reader (OCR) files

These files let the app read a vehicle number plate from the camera on the
device itself, with no API key and no per-scan cost. They are loaded only when
someone opens "Scan" on a Vehicle number field (see
`src/components/PlateScanner.jsx`).

| File | From (npm) | Version |
| --- | --- | --- |
| `tesseract.min.js` | `tesseract.js/dist` | 7.0.0 |
| `worker.min.js` | `tesseract.js/dist` | 7.0.0 |
| `tesseract-core-lstm.wasm.js` | `tesseract.js-core` | 7.0.0 |
| `eng.traineddata.gz` | `@tesseract.js-data/eng/4.0.0_best_int` | 1.0.0 |

To update: `npm pack` the packages above and copy the same four files here.
Keep `tesseract.min.js`, `worker.min.js` and the core file on the same version.

Tesseract.js and Tesseract are licensed under Apache-2.0 (see `LICENSE.txt`).
