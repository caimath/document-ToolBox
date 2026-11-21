import './style.css';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

const $ = (selector) => document.querySelector(selector);
const state = { mergeFiles: [], splitFile: null, compressFile: null, organizeFile: null, organizeDocument: null, organizePages: [], watermarkFile: null, watermarkPreviewDocument: null, watermarkPosition: { x: 0.5, y: 0.5 }, photoFiles: [], metadataFile: null };
let progressStartedAt = 0;
let progressClock = null;
const formatSize = (size) => size < 1024 * 1024 ? `${(size / 1024).toFixed(0)} Ko` : `${(size / 1024 / 1024).toFixed(1)} Mo`;
const safeName = (name) => name.replace(/\.pdf$/i, '').replace(/[\\/:*?"<>|]/g, '-');
const watermarkPageScale = (width, height) => Math.min(width / (width >= height ? 842 : 595), height / (width >= height ? 595 : 842));
const setStatus = (message = '', error = false) => {
  const box = $('#status');
  box.textContent = message;
  box.classList.toggle('error', error);
  box.classList.toggle('visible', Boolean(message));
};
const setSelectedRemoveDisabled = (disabled) => {
  document.querySelectorAll('.selected-file .remove-file').forEach((button) => { button.disabled = disabled; });
};
const progressClockText = () => `${Math.floor((Date.now() - progressStartedAt) / 1000)} s écoulées`;
const startProgress = (label, detail, estimated = false) => {
  clearInterval(progressClock);
  progressStartedAt = Date.now();
  $('#progress-card').classList.remove('hidden', 'is-complete');
  $('#progress-label').textContent = label;
  $('#progress-detail').textContent = detail;
  $('#progress-time').textContent = '0 s écoulées';
  $('#progress-percent').textContent = estimated ? '…' : '0 %';
  $('#progress-fill').style.width = estimated ? '18%' : '0%';
  $('#progress-bar').setAttribute('aria-valuenow', estimated ? '0' : '0');
  setSelectedRemoveDisabled(true);
  setStatus();
  progressClock = setInterval(() => { $('#progress-time').textContent = progressClockText(); }, 1000);
};
const updateProgress = (percent, label, detail) => {
  const value = Math.max(0, Math.min(100, Math.round(percent)));
  $('#progress-fill').style.width = `${value}%`;
  $('#progress-percent').textContent = `${value} %`;
  $('#progress-bar').setAttribute('aria-valuenow', String(value));
  $('#progress-label').textContent = label;
  $('#progress-detail').textContent = detail;
  $('#progress-time').textContent = progressClockText();
};
const completeProgress = (message) => {
  clearInterval(progressClock);
  setSelectedRemoveDisabled(false);
  updateProgress(100, 'Terminé', message);
  $('#progress-card').classList.add('is-complete');
  setTimeout(() => $('#progress-card').classList.add('hidden'), 5000);
};
const failProgress = (message) => {
  clearInterval(progressClock);
  setSelectedRemoveDisabled(false);
  $('#progress-card').classList.add('hidden');
  setStatus(message, true);
};
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
const download = (blob, name) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
};
const validatePdf = (file) => {
  if (!file) return false;
  if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
    setStatus('Ce fichier ne semble pas être un PDF.', true);
    return false;
  }
  return true;
};
const showSelected = (element, file, onRemove) => {
  element.innerHTML = `<span class="file-badge">PDF</span><span class="file-name"></span><span class="file-size"></span><button class="remove-file" type="button" title="Retirer ce fichier">×</button>`;
  element.querySelector('.file-name').textContent = file.name;
  element.querySelector('.file-size').textContent = formatSize(file.size);
  const removeButton = element.querySelector('.remove-file');
  removeButton.setAttribute('aria-label', `Retirer ${file.name}`);
  removeButton.addEventListener('click', () => {
    onRemove();
    element.replaceChildren();
    element.classList.add('hidden');
    setStatus();
  });
  element.classList.remove('hidden');
};
const stripJpegMetadata = (bytes) => {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return bytes;
  const chunks = [bytes.subarray(0, 2)];
  let outputLength = 2;
  const append = (chunk) => { chunks.push(chunk); outputLength += chunk.length; };
  let offset = 2;
  while (offset < bytes.length) {
    const markerStart = offset;
    if (bytes[offset] !== 0xff) return bytes;
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
    if (offset >= bytes.length) return bytes;
    const marker = bytes[offset++];
    if (marker === 0xda || marker === 0xd9) { append(bytes.subarray(markerStart)); break; }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { append(bytes.subarray(markerStart, offset)); continue; }
    if (offset + 2 > bytes.length) return bytes;
    const segmentLength = (bytes[offset] << 8) | bytes[offset + 1];
    const segmentEnd = offset + segmentLength;
    if (segmentLength < 2 || segmentEnd > bytes.length) return bytes;
    const payload = bytes.subarray(offset + 2, segmentEnd);
    const isPrivateMetadata = marker === 0xe1 || marker === 0xed || marker === 0xfe;
    if (!isPrivateMetadata) append(bytes.subarray(markerStart, segmentEnd));
    offset = segmentEnd;
  }
  const cleaned = new Uint8Array(outputLength);
  let writeOffset = 0;
  for (const chunk of chunks) { cleaned.set(chunk, writeOffset); writeOffset += chunk.length; }
  return cleaned.length === bytes.length ? bytes : cleaned;
};
const stripPdfMetadata = async (pdf, PDFName, PDFRef) => {
  const { PDFRawStream, PDFDict, PDFArray } = await import('pdf-lib');
  const infoRef = pdf.context.trailerInfo.Info;
  if (infoRef instanceof PDFRef) pdf.context.delete(infoRef);
  pdf.context.trailerInfo.Info = undefined;
  const metadataKey = PDFName.of('Metadata');
  const metadataRef = pdf.catalog.get(metadataKey);
  if (metadataRef instanceof PDFRef) pdf.context.delete(metadataRef);
  pdf.catalog.delete(metadataKey);
  pdf.catalog.delete(PDFName.of('Lang'));
  pdf.catalog.delete(PDFName.of('PieceInfo'));
  const visitedXObjects = new Set();
  const cleanedImageReferences = new Map();
  const stripImageXObjects = (resources) => {
    const xObjects = resources?.lookupMaybe(PDFName.of('XObject'), PDFDict);
    if (!xObjects) return;
    for (const [name, objectRef] of xObjects.entries()) {
      const key = objectRef.toString();
      if (cleanedImageReferences.has(key)) { xObjects.set(name, cleanedImageReferences.get(key)); continue; }
      if (visitedXObjects.has(key)) continue;
      visitedXObjects.add(key);
      const stream = pdf.context.lookupMaybe(objectRef, PDFRawStream);
      if (!stream) continue;
      const subtype = stream.dict.get(PDFName.of('Subtype'))?.toString();
      if (subtype === '/Form') {
        stripImageXObjects(stream.dict.lookupMaybe(PDFName.of('Resources'), PDFDict));
        continue;
      }
      if (subtype !== '/Image') continue;
      const filter = stream.dict.get(PDFName.of('Filter'));
      const filters = filter instanceof PDFArray ? filter.asArray() : [filter];
      if (!filters.some((entry) => entry?.toString() === '/DCTDecode' || entry?.toString() === '/DCT')) continue;
      const cleanedBytes = stripJpegMetadata(stream.contents);
      if (cleanedBytes === stream.contents) continue;
      const replacementDictionary = Object.fromEntries(stream.dict.entries().map(([keyName, value]) => [keyName.toString().slice(1), value]));
      replacementDictionary.Length = cleanedBytes.length;
      const replacementStream = pdf.context.stream(cleanedBytes, replacementDictionary);
      const replacementRef = pdf.context.register(replacementStream);
      cleanedImageReferences.set(key, replacementRef);
      xObjects.set(name, replacementRef);
    }
  };
  for (const page of pdf.getPages()) {
    const pageMetadata = page.node.get(metadataKey);
    if (pageMetadata instanceof PDFRef) pdf.context.delete(pageMetadata);
    page.node.delete(metadataKey);
    page.node.delete(PDFName.of('PieceInfo'));
    stripImageXObjects(page.node.Resources());
  }
};
const savePdfWithMetadataOption = async (pdf, checkboxId, PDFName, PDFRef) => {
  const removeMetadata = $(`#${checkboxId}`)?.checked ?? false;
  if (removeMetadata) await stripPdfMetadata(pdf, PDFName, PDFRef);
  return pdf.save({ updateMetadata: !removeMetadata });
};

const showTool = (tool) => {
  setStatus();
  document.querySelectorAll('.directory-card').forEach((card) => {
    const active = card.dataset.tool === tool;
    card.classList.toggle('is-current', active);
    card.setAttribute('aria-pressed', String(active));
  });
  document.querySelectorAll('.tool-panel').forEach((panel) => {
    const active = panel.id === `panel-${tool}`;
    panel.classList.toggle('hidden', !active);
    panel.setAttribute('aria-hidden', String(!active));
  });
  $('#tool-switcher').classList.remove('hidden');
  $(`#panel-${tool}`).scrollIntoView({ behavior: 'smooth', block: 'start' });
};
document.querySelectorAll('.directory-card').forEach((card) => card.addEventListener('click', () => showTool(card.dataset.tool)));
$('#back-to-tools').addEventListener('click', () => {
  setStatus();
  document.querySelectorAll('.tool-panel').forEach((panel) => {
    panel.classList.add('hidden');
    panel.setAttribute('aria-hidden', 'true');
  });
  document.querySelectorAll('.directory-card').forEach((card) => {
    card.classList.remove('is-current');
    card.setAttribute('aria-pressed', 'false');
  });
  $('#tool-switcher').classList.add('hidden');
  $('#tools').scrollIntoView({ behavior: 'smooth', block: 'start' });
});
$('#brand-home').addEventListener('click', (event) => {
  event.preventDefault();
  $('#back-to-tools').click();
  window.scrollTo({ top: 0, behavior: 'smooth' });
});
let selectedToolCategory = 'all';
const filterDirectory = () => {
  let visibleCount = 0;
  document.querySelectorAll('.directory-card').forEach((card) => {
    const visible = selectedToolCategory === 'all' || card.dataset.category === selectedToolCategory;
    card.classList.toggle('hidden', !visible);
    if (visible) visibleCount += 1;
  });
  $('#directory-empty').classList.toggle('hidden', visibleCount > 0);
};
document.querySelectorAll('.category-filter').forEach((button) => button.addEventListener('click', () => {
  if (!$('#tool-switcher').classList.contains('hidden')) $('#back-to-tools').click();
  selectedToolCategory = button.dataset.category;
  document.querySelectorAll('.category-filter').forEach((item) => {
    const active = item === button;
    item.classList.toggle('active', active);
    item.setAttribute('aria-pressed', String(active));
  });
  filterDirectory();
}));

const mergeInput = $('#merge-files');
const mergeList = $('#merge-list');
const updateMergeList = () => {
  mergeList.replaceChildren();
  state.mergeFiles.forEach((file, index) => {
    const row = document.createElement('div');
    row.className = 'file-row';
    row.innerHTML = `<span class="file-badge">PDF</span><span class="file-name"></span><span class="file-size"></span><button class="move-file" type="button" aria-label="Déplacer vers le haut">↑</button><button class="move-file" type="button" aria-label="Déplacer vers le bas">↓</button><button class="remove-file" type="button" aria-label="Retirer ce fichier">×</button>`;
    row.querySelector('.file-name').textContent = file.name;
    row.querySelector('.file-size').textContent = formatSize(file.size);
    const [upButton, downButton, removeButton] = row.querySelectorAll('button');
    upButton.disabled = index === 0;
    downButton.disabled = index === state.mergeFiles.length - 1;
    upButton.addEventListener('click', () => {
      [state.mergeFiles[index - 1], state.mergeFiles[index]] = [state.mergeFiles[index], state.mergeFiles[index - 1]];
      updateMergeList();
    });
    downButton.addEventListener('click', () => {
      [state.mergeFiles[index + 1], state.mergeFiles[index]] = [state.mergeFiles[index], state.mergeFiles[index + 1]];
      updateMergeList();
    });
    removeButton.addEventListener('click', () => {
      state.mergeFiles.splice(index, 1);
      updateMergeList();
    });
    mergeList.append(row);
  });
  $('#merge-action').disabled = state.mergeFiles.length < 2;
  $('#merge-hint').textContent = state.mergeFiles.length ? `${state.mergeFiles.length} fichier${state.mergeFiles.length > 1 ? 's' : ''} · utilisez les flèches pour choisir l’ordre` : 'Choisissez au moins 2 fichiers PDF.';
};
mergeInput.addEventListener('change', () => {
  const files = [...mergeInput.files];
  if (files.some((file) => !validatePdf(file))) return;
  const alreadyAdded = new Set(state.mergeFiles.map((file) => `${file.name}:${file.size}:${file.lastModified}`));
  state.mergeFiles.push(...files.filter((file) => !alreadyAdded.has(`${file.name}:${file.size}:${file.lastModified}`)));
  mergeInput.value = '';
  updateMergeList();
});
$('#merge-action').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  startProgress('Préparation de la fusion', 'Les documents sont traités un à un.');
  try {
    await nextFrame();
    const { PDFDocument, PDFName, PDFRef } = await import('pdf-lib');
    const output = await PDFDocument.create();
    for (const [index, file] of state.mergeFiles.entries()) {
      updateProgress(index / state.mergeFiles.length * 90, 'Ajout des documents', `Document ${index + 1} sur ${state.mergeFiles.length} · ${file.name}`);
      await nextFrame();
      const pdf = await PDFDocument.load(await file.arrayBuffer());
      const pages = await output.copyPages(pdf, pdf.getPageIndices());
      pages.forEach((page) => output.addPage(page));
      updateProgress((index + 1) / state.mergeFiles.length * 90, 'Ajout des documents', `${index + 1} sur ${state.mergeFiles.length} documents ajoutés`);
    }
    updateProgress(95, 'Création du PDF final', 'Préparation du téléchargement…');
    await nextFrame();
    download(new Blob([await savePdfWithMetadataOption(output, 'merge-strip-metadata', PDFName, PDFRef)], { type: 'application/pdf' }), 'documents-fusionnes.pdf');
    completeProgress('Votre PDF fusionné a été téléchargé.');
  } catch (error) {
    console.error(error);
    failProgress('Fusion impossible. Vérifiez que vos fichiers ne sont pas protégés par un mot de passe.');
  } finally { button.disabled = state.mergeFiles.length < 2; }
});

$('#split-file').addEventListener('change', (event) => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!validatePdf(file)) return;
  state.splitFile = file;
  showSelected($('#split-selected'), file, () => {
    state.splitFile = null;
    $('#split-pages').value = '';
    $('#split-pages-wrap').classList.add('hidden');
    $('#split-action').disabled = true;
    $('#split-strip-metadata').checked = false;
    $('#split-hint').textContent = 'Choisissez un fichier PDF.';
  });
  $('#split-pages-wrap').classList.remove('hidden');
  $('#split-action').disabled = false;
  $('#split-hint').textContent = 'Séparez les pages ou plages par une virgule.';
  setStatus();
});
function parsePages(value, count) {
  const pages = new Set();
  for (const part of value.split(',').map((entry) => entry.trim()).filter(Boolean)) {
    const match = part.match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!match) throw new Error('Format invalide');
    const start = Number(match[1]);
    const end = Number(match[2] || match[1]);
    if (start < 1 || end < start || end > count) throw new Error('Page hors limites');
    for (let page = start; page <= end; page += 1) pages.add(page - 1);
  }
  return [...pages].sort((a, b) => a - b);
}
$('#split-action').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  setSelectedRemoveDisabled(true);
  setStatus('Préparation des pages…');
  try {
    const { PDFDocument, PDFName, PDFRef } = await import('pdf-lib');
    const source = await PDFDocument.load(await state.splitFile.arrayBuffer());
    const indexes = parsePages($('#split-pages').value, source.getPageCount());
    if (!indexes.length) throw new Error('Indiquez les pages à extraire.');
    const output = await PDFDocument.create();
    startProgress('Extraction des pages', `${indexes.length} page${indexes.length === 1 ? '' : 's'} à réunir dans un PDF.`);
    await nextFrame();
    for (const [position, index] of indexes.entries()) {
      updateProgress(position / indexes.length * 90, 'Extraction des pages', `Page ${index + 1} · ${position + 1} sur ${indexes.length}`);
      await nextFrame();
      const [page] = await output.copyPages(source, [index]);
      output.addPage(page);
      updateProgress((position + 1) / indexes.length * 90, 'Extraction des pages', `${position + 1} sur ${indexes.length} pages ajoutées`);
    }
    updateProgress(95, 'Création du PDF extrait', 'Préparation du téléchargement…');
    await nextFrame();
    download(new Blob([await savePdfWithMetadataOption(output, 'split-strip-metadata', PDFName, PDFRef)], { type: 'application/pdf' }), `${safeName(state.splitFile.name)}-pages-extraites.pdf`);
    completeProgress(`${indexes.length} page${indexes.length === 1 ? '' : 's'} réunie${indexes.length === 1 ? '' : 's'} dans un seul PDF.`);
  } catch (error) {
    console.error(error);
    failProgress(error.message === 'Format invalide' ? 'Format invalide. Essayez par exemple 1-3, 5.' : error.message === 'Page hors limites' ? 'Une page dépasse le nombre de pages du document.' : error.message || 'Impossible de diviser ce document.');
  } finally { button.disabled = false; setSelectedRemoveDisabled(false); }
});

const pageGrid = $('#page-grid');
let pageObserver;
let draggedPageId = null;
const arrangePages = () => {
  $('#organize-count').textContent = `${state.organizePages.length} page${state.organizePages.length === 1 ? '' : 's'} sélectionnée${state.organizePages.length === 1 ? '' : 's'}`;
  $('#organize-action').disabled = !state.organizePages.length;
  pageGrid.classList.toggle('hidden', !state.organizePages.length);
  if (!state.organizePages.length) return;
  pageObserver?.disconnect();
  pageObserver = new IntersectionObserver((entries) => {
    entries.filter((entry) => entry.isIntersecting).forEach((entry) => {
      const page = state.organizePages.find((item) => String(item.id) === entry.target.dataset.pageId);
      if (page && !page.rendered) drawPagePreview(page);
      pageObserver.unobserve(entry.target);
    });
  }, { root: pageGrid, rootMargin: '280px' });
  pageGrid.replaceChildren(...state.organizePages.map((page, position) => {
    const card = page.element || document.createElement('article');
    const existingCanvas = card.querySelector('canvas');
    card.className = 'page-card';
    card.draggable = true;
    card.dataset.pageId = String(page.id);
    card.setAttribute('aria-label', `Page ${position + 1}`);
    card.innerHTML = `<div class="page-preview"><canvas aria-label="Aperçu page ${page.id + 1}"></canvas><span class="page-number">${position + 1}</span></div><div class="page-actions"><button type="button" class="page-action rotate-page" aria-label="Pivoter la page de 90 degrés">↻</button><button type="button" class="page-action move-page-left" aria-label="Déplacer la page vers la gauche">←</button><button type="button" class="page-action move-page-right" aria-label="Déplacer la page vers la droite">→</button><button type="button" class="page-action delete-page" aria-label="Supprimer cette page">×</button></div>`;
    if (existingCanvas) card.querySelector('.page-preview').replaceChild(existingCanvas, card.querySelector('canvas'));
    page.element = card;
    card.querySelector('.rotate-page').addEventListener('click', () => { page.rotation = (page.rotation + 90) % 360; page.rendered = false; drawPagePreview(page); });
    card.querySelector('.move-page-left').disabled = position === 0;
    card.querySelector('.move-page-right').disabled = position === state.organizePages.length - 1;
    card.querySelector('.move-page-left').addEventListener('click', () => movePage(position, position - 1));
    card.querySelector('.move-page-right').addEventListener('click', () => movePage(position, position + 1));
    card.querySelector('.delete-page').disabled = state.organizePages.length === 1;
    card.querySelector('.delete-page').addEventListener('click', () => {
      state.organizePages = state.organizePages.filter((item) => item !== page);
      arrangePages();
    });
    card.addEventListener('dragstart', (event) => { draggedPageId = page.id; event.dataTransfer.effectAllowed = 'move'; card.classList.add('is-dragging'); });
    card.addEventListener('dragend', () => { draggedPageId = null; card.classList.remove('is-dragging'); });
    card.addEventListener('dragover', (event) => { event.preventDefault(); card.classList.add('drop-target'); });
    card.addEventListener('dragleave', () => card.classList.remove('drop-target'));
    card.addEventListener('drop', (event) => {
      event.preventDefault();
      card.classList.remove('drop-target');
      const from = state.organizePages.findIndex((item) => item.id === draggedPageId);
      if (from >= 0) movePage(from, position);
    });
    const previewCanvas = card.querySelector('canvas');
    previewCanvas.dataset.pageId = String(page.id);
    if (!page.rendered) pageObserver.observe(previewCanvas);
    return card;
  }));
};
function movePage(from, to) {
  if (to < 0 || to >= state.organizePages.length) return;
  const [page] = state.organizePages.splice(from, 1);
  state.organizePages.splice(to, 0, page);
  arrangePages();
}
async function drawPagePreview(page) {
  try {
    const pdfPage = await state.organizeDocument.getPage(page.id + 1);
    const rotation = (pdfPage.rotate + page.rotation) % 360;
    const viewport = pdfPage.getViewport({ scale: 0.55, rotation });
    const canvas = page.element.querySelector('canvas');
    const context = canvas.getContext('2d');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await pdfPage.render({ canvas, canvasContext: context, viewport }).promise;
    page.rendered = true;
  } catch (error) { console.error('Aperçu de page indisponible', error); }
}
$('#organize-file').addEventListener('change', async (event) => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!validatePdf(file)) return;
  $('#organize-hint').textContent = 'Lecture du document pour créer les aperçus…';
  try {
    const pdfjs = await import('pdfjs-dist');
    pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
    state.organizeDocument = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    state.organizeFile = file;
    state.organizePages = Array.from({ length: state.organizeDocument.numPages }, (_, id) => ({ id, rotation: 0, rendered: false, element: null }));
    showSelected($('#organize-selected'), file, () => {
      const documentToClose = state.organizeDocument;
      state.organizeFile = null;
      state.organizeDocument = null;
      state.organizePages = [];
      pageObserver?.disconnect();
      documentToClose?.destroy().catch((error) => console.warn('Fermeture du PDF', error));
      $('#page-grid').replaceChildren();
      $('#page-grid').classList.add('hidden');
      $('#organize-toolbar').classList.add('hidden');
      $('#organize-count').textContent = '0 page';
      $('#organize-action').disabled = true;
      $('#organize-strip-metadata').checked = false;
      $('#organize-hint').textContent = 'Choisissez un PDF pour afficher ses pages.';
    });
    $('#organize-toolbar').classList.remove('hidden');
    $('#organize-hint').textContent = 'Glissez les pages pour les réordonner, ou utilisez leurs commandes.';
    $('#organize-reset').onclick = () => {
      state.organizePages = Array.from({ length: state.organizeDocument.numPages }, (_, id) => ({ id, rotation: 0, rendered: false, element: null }));
      arrangePages();
    };
    arrangePages();
  } catch (error) {
    console.error(error);
    $('#organize-hint').textContent = 'Impossible de lire ce PDF. Il est peut-être protégé par un mot de passe.';
    setStatus('Le PDF n’a pas pu être ouvert pour prévisualiser ses pages.', true);
  }
});
$('#organize-action').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  startProgress('Préparation du PDF', `${state.organizePages.length} pages à organiser.`);
  try {
    const { PDFDocument, degrees, PDFName, PDFRef } = await import('pdf-lib');
    const source = await PDFDocument.load(await state.organizeFile.arrayBuffer());
    const output = await PDFDocument.create();
    await nextFrame();
    for (const [index, item] of state.organizePages.entries()) {
      updateProgress(index / state.organizePages.length * 90, 'Organisation des pages', `Page ${index + 1} sur ${state.organizePages.length}`);
      await nextFrame();
      const [page] = await output.copyPages(source, [item.id]);
      page.setRotation(degrees((page.getRotation().angle + item.rotation) % 360));
      output.addPage(page);
    }
    updateProgress(95, 'Création du PDF final', 'Préparation du téléchargement…');
    await nextFrame();
    download(new Blob([await savePdfWithMetadataOption(output, 'organize-strip-metadata', PDFName, PDFRef)], { type: 'application/pdf' }), `${safeName(state.organizeFile.name)}-organise.pdf`);
    completeProgress('PDF exporté avec les pages réordonnées, supprimées et pivotées.');
  } catch (error) {
    console.error(error);
    failProgress('Impossible d’exporter ce PDF. Vérifiez qu’il ne nécessite pas de mot de passe.');
  } finally { button.disabled = state.organizePages.length === 0; }
});

let watermarkSelectionId = 0;
const retiredWatermarkPreviews = [];
const destroyRetiredWatermarkPreviews = () => {
  for (const preview of retiredWatermarkPreviews.splice(0)) {
    preview.destroy().catch((error) => console.warn('Fermeture de l’ancien aperçu PDF', error));
  }
};
const clearWatermarkFile = () => {
  watermarkSelectionId += 1;
  state.watermarkFile = null;
  const preview = state.watermarkPreviewDocument;
  state.watermarkPreviewDocument = null;
  watermarkRenderTask?.cancel();
  if (preview) retiredWatermarkPreviews.push(preview);
  destroyRetiredWatermarkPreviews();
  $('#watermark-action').disabled = true;
  $('#watermark-strip-metadata').checked = false;
  $('#watermark-preview-mode').value = 'blank';
  $('#watermark-preview-page').value = '1';
  $('#watermark-preview-page').max = '1';
  $('#watermark-preview-page').classList.add('hidden');
  $('#watermark-page-label').classList.add('hidden');
  $('#watermark-hint').textContent = 'Le filigrane sera ajouté sur chaque page du PDF.';
  $('#watermark-preview-caption').textContent = 'Aperçu sur une page blanche au format A4.';
  watermarkBaseImage = null;
  watermarkPreviewMetrics = null;
  scheduleWatermarkPreview();
};
$('#watermark-file').addEventListener('change', async (event) => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!validatePdf(file)) return;
  const selectionId = ++watermarkSelectionId;
  state.watermarkFile = file;
  showSelected($('#watermark-selected'), file, clearWatermarkFile);
  $('#watermark-action').disabled = !$('#watermark-text').value.trim();
  const previewCanvas = $('#watermark-preview-canvas');
  previewCanvas.width = 300;
  previewCanvas.height = 360;
  const previewContext = previewCanvas.getContext('2d');
  previewContext.fillStyle = '#fff';
  previewContext.fillRect(0, 0, previewCanvas.width, previewCanvas.height);
  watermarkBaseImage = null;
  watermarkPreviewMetrics = null;
  $('#watermark-preview-mode').value = 'pdf';
  $('#watermark-preview-caption').textContent = 'Chargement de l’aperçu du nouveau PDF…';
  const previousPreview = state.watermarkPreviewDocument;
  state.watermarkPreviewDocument = null;
  watermarkRenderTask?.cancel();
  if (previousPreview) retiredWatermarkPreviews.push(previousPreview);
  $('#watermark-preview-page').classList.add('hidden');
  $('#watermark-page-label').classList.add('hidden');
  $('#watermark-hint').textContent = 'Le filigrane sera appliqué à toutes les pages.';
  setStatus();
  try {
    const pdfjs = await import('pdfjs-dist');
    pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
    const previewDocument = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    if (selectionId !== watermarkSelectionId) { await previewDocument.destroy(); return; }
    state.watermarkPreviewDocument = previewDocument;
    $('#watermark-preview-page').max = String(state.watermarkPreviewDocument.numPages);
    $('#watermark-preview-page').value = '1';
    const isPdfPreview = $('#watermark-preview-mode').value === 'pdf';
    $('#watermark-preview-page').classList.toggle('hidden', !isPdfPreview);
    $('#watermark-page-label').classList.toggle('hidden', !isPdfPreview);
    scheduleWatermarkPreview();
  } catch (error) {
    if (selectionId !== watermarkSelectionId) return;
    console.error(error);
    $('#watermark-hint').textContent = 'Le filigrane reste utilisable, mais l’aperçu PDF est indisponible.';
    $('#watermark-preview-caption').textContent = 'Impossible de charger l’aperçu de ce PDF. Le fichier reste utilisable pour l’export.';
    destroyRetiredWatermarkPreviews();
  }
});
$('#watermark-text').addEventListener('input', (event) => {
  $('#watermark-action').disabled = !state.watermarkFile || !event.target.value.trim();
  scheduleWatermarkOverlay();
});
$('#watermark-opacity').addEventListener('input', (event) => {
  $('#watermark-opacity-value').textContent = `${event.target.value} %`;
  scheduleWatermarkOverlay();
});
$('#watermark-size').addEventListener('input', (event) => {
  $('#watermark-size-value').textContent = `${event.target.value} pt`;
  scheduleWatermarkOverlay();
});
$('#watermark-angle').addEventListener('input', (event) => {
  const angle = Number(event.target.value);
  $('#watermark-angle-value').textContent = `${angle}°`;
  scheduleWatermarkOverlay();
});
$('#watermark-color').addEventListener('input', scheduleWatermarkOverlay);
$('#watermark-preview-mode').addEventListener('change', () => {
  const isPdf = $('#watermark-preview-mode').value === 'pdf' && state.watermarkPreviewDocument;
  $('#watermark-preview-page').classList.toggle('hidden', !isPdf);
  $('#watermark-page-label').classList.toggle('hidden', !isPdf);
  scheduleWatermarkPreview();
});
$('#watermark-preview-page').addEventListener('input', scheduleWatermarkPreview);
const watermarkCanvas = $('#watermark-preview-canvas');
let draggingWatermark = false;
const moveWatermarkToPointer = (event) => {
  const bounds = watermarkCanvas.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return;
  state.watermarkPosition = {
    x: Math.max(0.08, Math.min(0.92, (event.clientX - bounds.left) / bounds.width)),
    y: Math.max(0.08, Math.min(0.92, 1 - (event.clientY - bounds.top) / bounds.height)),
  };
  scheduleWatermarkOverlay();
};
watermarkCanvas.addEventListener('pointerdown', (event) => {
  if (!$('#watermark-text').value.trim()) return;
  draggingWatermark = true;
  watermarkCanvas.classList.add('is-dragging');
  watermarkCanvas.setPointerCapture(event.pointerId);
  moveWatermarkToPointer(event);
});
watermarkCanvas.addEventListener('pointermove', (event) => {
  if (draggingWatermark) moveWatermarkToPointer(event);
});
const stopWatermarkDrag = () => {
  draggingWatermark = false;
  watermarkCanvas.classList.remove('is-dragging');
};
watermarkCanvas.addEventListener('pointerup', stopWatermarkDrag);
watermarkCanvas.addEventListener('pointercancel', stopWatermarkDrag);
$('#watermark-center').addEventListener('click', () => {
  state.watermarkPosition = { x: 0.5, y: 0.5 };
  scheduleWatermarkOverlay();
});
let watermarkPreviewFrame = 0;
let watermarkOverlayFrame = 0;
let watermarkRenderTask;
let watermarkPreviewRevision = 0;
let watermarkBaseImage = null;
let watermarkPreviewMetrics = null;
function scheduleWatermarkPreview() {
  const revision = ++watermarkPreviewRevision;
  cancelAnimationFrame(watermarkPreviewFrame);
  watermarkPreviewFrame = requestAnimationFrame(() => drawWatermarkPreview(revision));
}
function scheduleWatermarkOverlay() {
  cancelAnimationFrame(watermarkOverlayFrame);
  watermarkOverlayFrame = requestAnimationFrame(drawWatermarkOverlay);
}
scheduleWatermarkPreview();
async function drawWatermarkPreview(revision) {
  const previousRender = watermarkRenderTask;
  if (previousRender) {
    previousRender.cancel();
    try { await previousRender.promise; } catch { /* The previous render was cancelled. */ }
    if (watermarkRenderTask === previousRender) watermarkRenderTask = null;
  }
  if (revision !== watermarkPreviewRevision) return;
  const canvas = $('#watermark-preview-canvas');
  const context = canvas.getContext('2d');
  watermarkBaseImage = null;
  watermarkPreviewMetrics = null;
  const mode = $('#watermark-preview-mode').value;
  const previewDocument = state.watermarkPreviewDocument;
  let pageWidth = 595;
  let pageHeight = 842;
  let scale = Math.min(360 / pageWidth, 370 / pageHeight);
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  if (mode === 'pdf' && !previewDocument) {
    canvas.width = 300;
    canvas.height = 360;
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    $('#watermark-preview-caption').textContent = 'Chargement de l’aperçu du PDF…';
    return;
  }
  if (mode === 'pdf' && previewDocument) {
    const pageNumber = Math.max(1, Math.min(previewDocument.numPages, Number($('#watermark-preview-page').value) || 1));
    $('#watermark-preview-page').value = String(pageNumber);
    try {
      const page = await previewDocument.getPage(pageNumber);
      if (revision !== watermarkPreviewRevision || previewDocument !== state.watermarkPreviewDocument) return;
      const viewport = page.getViewport({ scale: 1, rotation: 0 });
      scale = Math.min(360 / viewport.width, 370 / viewport.height);
      const scaledViewport = page.getViewport({ scale, rotation: 0 });
      const renderCanvas = document.createElement('canvas');
      renderCanvas.width = Math.ceil(scaledViewport.width);
      renderCanvas.height = Math.ceil(scaledViewport.height);
      canvas.width = renderCanvas.width;
      canvas.height = renderCanvas.height;
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      const renderTask = page.render({ canvas: renderCanvas, canvasContext: renderCanvas.getContext('2d'), viewport: scaledViewport });
      watermarkRenderTask = renderTask;
      try { await renderTask.promise; }
      finally { if (watermarkRenderTask === renderTask) watermarkRenderTask = null; }
      if (revision !== watermarkPreviewRevision || previewDocument !== state.watermarkPreviewDocument) return;
      canvas.width = renderCanvas.width;
      canvas.height = renderCanvas.height;
      context.drawImage(renderCanvas, 0, 0);
      pageWidth = viewport.width;
      pageHeight = viewport.height;
      $('#watermark-preview-caption').textContent = `Aperçu de la page ${pageNumber} sur ${previewDocument.numPages}. Faites glisser le texte pour le positionner.`;
    } catch (error) {
      if (error?.name !== 'RenderingCancelledException') {
        console.error('Impossible de rendre l’aperçu PDF', error);
        if (revision === watermarkPreviewRevision) {
          $('#watermark-preview-caption').textContent = 'Aperçu indisponible pour ce PDF. Le fichier reste utilisable.';
          destroyRetiredWatermarkPreviews();
        }
      }
      return;
    }
  } else {
    canvas.width = Math.ceil(pageWidth * scale);
    canvas.height = Math.ceil(pageHeight * scale);
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    $('#watermark-preview-caption').textContent = 'Aperçu sur une page blanche au format A4.';
  }
  if (revision !== watermarkPreviewRevision) return;
  watermarkPreviewMetrics = { pageWidth, pageHeight, scale };
  watermarkBaseImage = context.getImageData(0, 0, canvas.width, canvas.height);
  drawWatermarkOverlay();
  if (previewDocument === state.watermarkPreviewDocument) destroyRetiredWatermarkPreviews();
}
function drawWatermarkOverlay() {
  const canvas = $('#watermark-preview-canvas');
  const context = canvas.getContext('2d');
  if (!watermarkBaseImage || !watermarkPreviewMetrics) return;
  context.putImageData(watermarkBaseImage, 0, 0);
  const { pageWidth, pageHeight, scale } = watermarkPreviewMetrics;
  const text = $('#watermark-text').value.trim();
  if (!text) return;
  const requestedSize = Number($('#watermark-size').value) * watermarkPageScale(pageWidth, pageHeight);
  context.save();
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.font = `${requestedSize * scale}px Helvetica, Arial, sans-serif`;
  context.translate(pageWidth * state.watermarkPosition.x * scale, canvas.height - pageHeight * state.watermarkPosition.y * scale);
  context.rotate(Number($('#watermark-angle').value) * Math.PI / 180);
  context.globalAlpha = 1 - Number($('#watermark-opacity').value) / 100;
  context.fillStyle = $('#watermark-color').value;
  context.fillText(text, 0, 0);
  context.restore();
}
$('#watermark-action').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  const text = $('#watermark-text').value.trim();
  if (!text || !state.watermarkFile) return;
  button.disabled = true;
  setStatus('Lecture du PDF…');
  try {
    const { PDFDocument, StandardFonts, rgb, degrees, PDFName, PDFRef } = await import('pdf-lib');
    const pdf = await PDFDocument.load(await state.watermarkFile.arrayBuffer());
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const requestedSize = Number($('#watermark-size').value);
    const opacity = 1 - Number($('#watermark-opacity').value) / 100;
    const hex = $('#watermark-color').value.slice(1);
    const color = rgb(parseInt(hex.slice(0, 2), 16) / 255, parseInt(hex.slice(2, 4), 16) / 255, parseInt(hex.slice(4, 6), 16) / 255);
    const pages = pdf.getPages();
    startProgress('Ajout du filigrane', `Application sur ${pages.length} page${pages.length === 1 ? '' : 's'}.`);
    await nextFrame();
    for (const [index, page] of pages.entries()) {
      updateProgress(index / pages.length * 90, 'Application du filigrane', `Page ${index + 1} sur ${pages.length}`);
      await nextFrame();
      const { width, height } = page.getSize();
      const fontSize = requestedSize * watermarkPageScale(width, height);
      const textWidth = font.widthOfTextAtSize(text, fontSize);
      const rotation = -Number($('#watermark-angle').value);
      const angle = rotation * Math.PI / 180;
      const textHeight = fontSize * 0.3;
      const centerOffsetX = (textWidth / 2) * Math.cos(angle) - (textHeight / 2) * Math.sin(angle);
      const centerOffsetY = (textWidth / 2) * Math.sin(angle) + (textHeight / 2) * Math.cos(angle);
      const centerX = width * state.watermarkPosition.x;
      const centerY = height * state.watermarkPosition.y;
      page.drawText(text, { x: centerX - centerOffsetX, y: centerY - centerOffsetY, size: fontSize, font, color, opacity, rotate: degrees(rotation) });
      updateProgress((index + 1) / pages.length * 90, 'Application du filigrane', `${index + 1} sur ${pages.length} pages traitées`);
    }
    updateProgress(95, 'Création du PDF filigrané', 'Préparation du téléchargement…');
    await nextFrame();
    download(new Blob([await savePdfWithMetadataOption(pdf, 'watermark-strip-metadata', PDFName, PDFRef)], { type: 'application/pdf' }), `${safeName(state.watermarkFile.name)}-filigrane.pdf`);
    completeProgress('Le PDF avec filigrane a été téléchargé.');
  } catch (error) {
    console.error(error);
    failProgress('Impossible d’ajouter le filigrane. Vérifiez que le PDF n’est pas protégé et que le texte est compatible.');
  } finally { button.disabled = !state.watermarkFile || !$('#watermark-text').value.trim(); }
});

const photoList = $('#photo-list');
const isPhoto = (file) => ['image/jpeg', 'image/png'].includes(file.type) || /\.(jpe?g|png)$/i.test(file.name);
const renderPhotoList = () => {
  photoList.replaceChildren();
  state.photoFiles.forEach((photo, index) => {
    const { file, rotation, previewUrl } = photo;
    const row = document.createElement('div');
    row.className = 'photo-row';
    row.innerHTML = `<div class="photo-thumb"><img alt="" /></div><div class="photo-details"><span class="image-badge">IMG</span><span class="file-name"></span><span class="file-size"></span></div><div class="photo-actions"><button class="move-file" type="button" aria-label="Déplacer vers le haut" title="Déplacer vers le haut">↑</button><button class="move-file" type="button" aria-label="Déplacer vers le bas" title="Déplacer vers le bas">↓</button><button class="move-file rotate-photo" type="button" aria-label="Tourner cette photo de 90 degrés" title="Tourner de 90°">↻</button><button class="remove-file" type="button" aria-label="Retirer cette photo">×</button></div>`;
    const thumbnail = row.querySelector('img');
    thumbnail.src = previewUrl;
    thumbnail.alt = `Aperçu de ${file.name}`;
    thumbnail.style.transform = `rotate(${rotation}deg)`;
    row.querySelector('.file-name').textContent = file.name;
    row.querySelector('.file-size').textContent = formatSize(file.size);
    const [up, down, rotate, remove] = row.querySelectorAll('button');
    up.disabled = index === 0;
    down.disabled = index === state.photoFiles.length - 1;
    up.addEventListener('click', () => { [state.photoFiles[index - 1], state.photoFiles[index]] = [state.photoFiles[index], state.photoFiles[index - 1]]; renderPhotoList(); });
    down.addEventListener('click', () => { [state.photoFiles[index + 1], state.photoFiles[index]] = [state.photoFiles[index], state.photoFiles[index + 1]]; renderPhotoList(); });
    rotate.addEventListener('click', () => { photo.rotation = (photo.rotation + 90) % 360; renderPhotoList(); });
    remove.addEventListener('click', () => { URL.revokeObjectURL(photo.previewUrl); state.photoFiles.splice(index, 1); renderPhotoList(); });
    photoList.append(row);
  });
  $('#photo-action').disabled = state.photoFiles.length === 0;
  $('#photo-hint').textContent = state.photoFiles.length ? `${state.photoFiles.length} photo${state.photoFiles.length === 1 ? '' : 's'} · flèches pour l’ordre, ↻ pour pivoter` : 'Ajoutez une ou plusieurs photos JPG ou PNG.';
};
const addPhotos = (files) => {
  if (files.some((file) => !isPhoto(file))) { setStatus('Seuls les fichiers JPG et PNG sont acceptés.', true); return; }
  const known = new Set(state.photoFiles.map(({ file }) => `${file.name}:${file.size}:${file.lastModified}`));
  state.photoFiles.push(...files
    .filter((file) => !known.has(`${file.name}:${file.size}:${file.lastModified}`))
    .map((file) => ({ file, rotation: 0, previewUrl: URL.createObjectURL(file) })));
  renderPhotoList();
  setStatus();
};
$('#photo-files').addEventListener('change', (event) => {
  addPhotos([...event.target.files]);
  event.target.value = '';
});
$('#photo-action').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  startProgress('Préparation du PDF', `${state.photoFiles.length} photo${state.photoFiles.length === 1 ? '' : 's'} à convertir.`);
  try {
    const { PDFDocument, degrees, PDFName, PDFRef } = await import('pdf-lib');
    const pdf = await PDFDocument.create();
    await nextFrame();
    for (const [index, photo] of state.photoFiles.entries()) {
      const { file, rotation } = photo;
      updateProgress(index / state.photoFiles.length * 90, 'Ajout des photos', `Photo ${index + 1} sur ${state.photoFiles.length} · ${file.name}`);
      await nextFrame();
      const bytes = new Uint8Array(await file.arrayBuffer());
      const isPng = file.type === 'image/png' || /\.png$/i.test(file.name);
      const imageBytes = !isPng && $('#photos-strip-metadata').checked ? stripJpegMetadata(bytes) : bytes;
      const image = isPng ? await pdf.embedPng(imageBytes) : await pdf.embedJpg(imageBytes);
      const quarterTurn = rotation % 180 !== 0;
      const visualWidth = quarterTurn ? image.height : image.width;
      const visualHeight = quarterTurn ? image.width : image.height;
      const landscape = visualWidth > visualHeight;
      const pageWidth = landscape ? 842 : 595;
      const pageHeight = landscape ? 595 : 842;
      const margin = 24;
      const scale = Math.min((pageWidth - margin * 2) / visualWidth, (pageHeight - margin * 2) / visualHeight);
      const width = image.width * scale;
      const height = image.height * scale;
      const page = pdf.addPage([pageWidth, pageHeight]);
      const radians = -rotation * Math.PI / 180;
      const corners = [[0, 0], [width, 0], [0, height], [width, height]]
        .map(([x, y]) => [x * Math.cos(radians) - y * Math.sin(radians), x * Math.sin(radians) + y * Math.cos(radians)]);
      const minX = Math.min(...corners.map(([x]) => x));
      const maxX = Math.max(...corners.map(([x]) => x));
      const minY = Math.min(...corners.map(([, y]) => y));
      const maxY = Math.max(...corners.map(([, y]) => y));
      const x = pageWidth / 2 - (minX + maxX) / 2;
      const y = pageHeight / 2 - (minY + maxY) / 2;
      page.drawImage(image, { x, y, width, height, rotate: degrees(-rotation) });
      updateProgress((index + 1) / state.photoFiles.length * 90, 'Ajout des photos', `${index + 1} sur ${state.photoFiles.length} photos intégrées`);
    }
    updateProgress(95, 'Création du PDF', 'Préparation du téléchargement…');
    await nextFrame();
    download(new Blob([await savePdfWithMetadataOption(pdf, 'photos-strip-metadata', PDFName, PDFRef)], { type: 'application/pdf' }), 'photos-converties.pdf');
    completeProgress(`${state.photoFiles.length} photo${state.photoFiles.length === 1 ? '' : 's'} réunie${state.photoFiles.length === 1 ? '' : 's'} dans un PDF.`);
  } catch (error) {
    console.error(error);
    failProgress('Impossible de convertir ces photos. Vérifiez que les fichiers sont bien des images JPG ou PNG valides.');
  } finally { button.disabled = state.photoFiles.length === 0; }
});

$('#metadata-file').addEventListener('change', (event) => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!validatePdf(file)) return;
  state.metadataFile = file;
  showSelected($('#metadata-selected'), file, () => {
    state.metadataFile = null;
    $('#metadata-action').disabled = true;
  });
  $('#metadata-action').disabled = false;
  setStatus();
});
$('#metadata-action').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  startProgress('Nettoyage des métadonnées', 'Les informations du document sont traitées localement.');
  try {
    const { PDFDocument, PDFName, PDFRef } = await import('pdf-lib');
    const pdf = await PDFDocument.load(await state.metadataFile.arrayBuffer(), { updateMetadata: false });
    await stripPdfMetadata(pdf, PDFName, PDFRef);
    await nextFrame();
    download(new Blob([await pdf.save({ updateMetadata: false })], { type: 'application/pdf' }), `${safeName(state.metadataFile.name)}-sans-metadonnees.pdf`);
    completeProgress('Les métadonnées du document ont été supprimées.');
  } catch (error) {
    console.error(error);
    failProgress('Impossible de nettoyer ce PDF. Il est peut-être protégé par un mot de passe.');
  } finally { button.disabled = !state.metadataFile; }
});

$('#compress-file').addEventListener('change', (event) => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!validatePdf(file)) return;
  state.compressFile = file;
  showSelected($('#compress-selected'), file, () => {
    state.compressFile = null;
    $('#compress-action').disabled = true;
    $('#compress-strip-metadata').checked = false;
    $('#compress-hint').textContent = 'Choisissez un fichier PDF.';
  });
  $('#compress-action').disabled = false;
  $('#compress-hint').textContent = 'Le PDF sera optimisé sans convertir ses pages en images.';
  setStatus();
});
$('#compress-action').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  startProgress('Préparation du moteur PDF', 'Le fichier est traité sur cet appareil.', true);
  try {
    await nextFrame();
    const worker = new Worker(new URL('/document-ToolBox/assets/compress-worker.js', window.location.href), { type: 'module' });
    const file = state.compressFile;
    worker.onmessage = async ({ data }) => {
      if (data.type === 'progress') {
        updateProgress(data.percent, data.label, data.detail);
        return;
      }
      worker.terminate();
      if (data.type === 'error') {
        failProgress(data.message || 'Optimisation impossible. Vérifiez que le PDF ne nécessite pas de mot de passe.');
        button.disabled = false;
        return;
      }
      let output = data.output;
      try {
        if ($('#compress-strip-metadata').checked) {
          const { PDFDocument, PDFName, PDFRef } = await import('pdf-lib');
          const pdf = await PDFDocument.load(output, { updateMetadata: false });
          await stripPdfMetadata(pdf, PDFName, PDFRef);
          output = await pdf.save({ updateMetadata: false });
        }
      } catch (error) {
        console.error(error);
        failProgress('Le PDF est optimisé, mais ses métadonnées n’ont pas pu être supprimées.');
        button.disabled = false;
        return;
      }
      const blob = new Blob([output], { type: 'application/pdf' });
      download(blob, `${safeName(file.name)}-compresse.pdf`);
      const change = Math.round((1 - blob.size / file.size) * 100);
      completeProgress(change > 0
        ? `PDF optimisé : ${change} % plus léger. Le texte, les images et les éléments vectoriels sont conservés.`
        : 'PDF réécrit sans perte, mais son poids n’a pas diminué. Les images déjà compressées limitent souvent le gain.');
      button.disabled = false;
    };
    worker.onerror = (error) => {
      worker.terminate();
      console.error(error);
      failProgress('Le moteur d’optimisation n’a pas pu démarrer dans ce navigateur.');
      button.disabled = false;
    };
    const buffer = await file.arrayBuffer();
    worker.postMessage(buffer, [buffer]);
  } catch (error) {
    console.error(error);
    failProgress('Optimisation impossible. Vérifiez que le PDF ne nécessite pas de mot de passe et que votre appareil dispose de mémoire suffisante.');
    button.disabled = false;
  }
});

for (const zone of document.querySelectorAll('.dropzone')) {
  for (const type of ['dragenter', 'dragover']) zone.addEventListener(type, (event) => { event.preventDefault(); zone.classList.add('dragging'); });
  for (const type of ['dragleave', 'drop']) zone.addEventListener(type, (event) => { event.preventDefault(); zone.classList.remove('dragging'); });
  zone.addEventListener('drop', (event) => {
    const input = zone.querySelector('input[type="file"]');
    const files = input.id === 'photo-files'
      ? [...event.dataTransfer.files].filter(isPhoto)
      : [...event.dataTransfer.files].filter((file) => validatePdf(file));
    if (!files.length) return;
    if (input.id === 'photo-files') {
      addPhotos(files);
    } else if (input.multiple) {
      const alreadyAdded = new Set(state.mergeFiles.map((file) => `${file.name}:${file.size}:${file.lastModified}`));
      state.mergeFiles.push(...files.filter((file) => !alreadyAdded.has(`${file.name}:${file.size}:${file.lastModified}`)));
      updateMergeList();
    } else {
      const transfer = new DataTransfer();
      transfer.items.add(files[0]);
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });
}
