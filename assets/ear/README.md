The app's own listener for voice questions on iPhones (assets/pa-ear.js). It runs on the phone; nothing is sent anywhere.
- vosk.worker.js, vosk.wasm: @lichess-org/vosk-browser 0.0.3 (npm), a WebAssembly build of Vosk. Apache License 2.0. Unchanged.
- model-en.bin: vosk-model-small-en-us-0.15 (Copyright 2020 Alpha Cephei Inc), Apache License 2.0, as a tar.gz, made smaller in Jan 2027 (41 -> 16 MB):
  graph/Gr.fst, a general language model that our own sentence list never uses, is replaced by its word list (graph/words.txt),
  and the matrices in am/final.mdl and ivector/final.ie are stored in Kaldi's own 16-bit format (CM2).
  It heard the same as the 41 MB one in 2,744 test questions (1,877 right, 1,878 before).
LICENSE.txt is the Apache License 2.0.
