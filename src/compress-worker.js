import createQpdf from '@neslinesli93/qpdf-wasm';

self.onmessage = async ({ data }) => {
  try {
    self.postMessage({ type: 'progress', percent: 8, label: 'Chargement du moteur PDF', detail: 'Préparation de qpdf WebAssembly…' });
    const qpdf = await createQpdf({
      noInitialRun: true,
      locateFile: () => new URL('./qpdf.wasm', self.location.href).href,
    });
    self.postMessage({ type: 'progress', percent: 30, label: 'Lecture du document', detail: 'Le fichier reste sur votre appareil.' });
    qpdf.FS.writeFile('/input.pdf', new Uint8Array(data));
    self.postMessage({ type: 'progress', percent: 42, label: 'Optimisation sans perte', detail: 'Recompression des flux et de la structure PDF…' });
    const code = qpdf.callMain([
      '--object-streams=generate',
      '--recompress-flate',
      '--compression-level=9',
      '/input.pdf',
      '/output.pdf',
    ]);
    if (code !== 0) throw new Error('qpdf n’a pas pu optimiser ce document.');
    const output = qpdf.FS.readFile('/output.pdf').slice();
    self.postMessage({ type: 'done', output: output.buffer }, [output.buffer]);
  } catch (error) {
    self.postMessage({ type: 'error', message: error.message || 'L’optimisation a échoué.' });
  }
};
