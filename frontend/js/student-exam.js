let currentExam = null;
let currentSubmission = null;
let pdfDoc = null;
let pdfPageNum = 1;
const objectUrlCache = new Map();

document.addEventListener('DOMContentLoaded', async () => {
  const user = await initProtectedPage(['student'], 'Examination Workspace');
  if (!user) return;

  const params = new URLSearchParams(window.location.search);
  const examId = params.get('exam_id');
  if (!examId) {
    showToast('Missing examination ID.', 'error');
    window.location.href = '/pages/student-dashboard.html';
    return;
  }

  if (window.pdfjsLib) {
    pdfjsLib.GlobalWorkerOptions.workerSrc =
      'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  }

  await loadExamAndState(examId);
  bindUploadHandlers();
});

async function loadExamAndState(examId) {
  try {
    currentExam = await api.get(`/exams/${examId}`);
    renderExamHeader();
    await loadQuestionPaper();

    if (currentExam.my_submission_id) {
      currentSubmission = await api.get(`/submissions/${currentExam.my_submission_id}`);
      renderSubmissionArea();
    } else if (currentExam.time_phase === 'active' && currentExam.status === 'published') {
      document.getElementById('start-exam-box').style.display = 'block';
      document.getElementById('start-exam-btn').onclick = startExam;
    } else {
      document.getElementById('start-exam-box').style.display = 'block';
      document.getElementById('start-exam-box').innerHTML =
        `<div class="empty-state">Examination is currently <strong>${escapeHtml(currentExam.time_phase)}</strong> and not open for new submissions.</div>`;
    }
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function renderExamHeader() {
  const e = currentExam;
  document.getElementById('exam-header-card').innerHTML = `
    <div class="flex justify-between items-center" style="flex-wrap:wrap;gap:12px;">
      <div>
        <h2 style="margin:0 0 4px;">${escapeHtml(e.title)}</h2>
        <div class="text-sm text-muted">${escapeHtml(e.subject)} • ${escapeHtml(e.department)} (${escapeHtml(e.academic_year)}) • Teacher: ${escapeHtml(e.teacher_name || '—')}</div>
      </div>
      <div class="flex gap-2 items-center">
        ${statusBadge(e.time_phase)}
        <span class="badge badge-primary">${e.total_marks} Marks</span>
        <span class="badge badge-neutral">${e.duration_minutes} Minutes</span>
      </div>
    </div>
    <div class="text-sm mt-3">
      <strong>Schedule:</strong> ${formatDateTime(e.start_time)} — ${formatDateTime(e.end_time)}
    </div>
    ${e.instructions ? `<div class="mt-3" style="padding:12px 14px;background:var(--surface-alt);border-radius:8px;font-size:0.9rem;"><strong>Instructions:</strong> ${escapeHtml(e.instructions)}</div>` : ''}
  `;
}

async function loadQuestionPaper() {
  const viewer = document.getElementById('question-paper-viewer');
  if (!currentExam.has_question_paper) {
    viewer.innerHTML = '<div class="empty-state">No question paper file uploaded for this exam.</div>';
    return;
  }
  try {
    const blob = await api.fetchProtectedBlob(`/exams/${currentExam.id}/question-paper/file`);
    const url = URL.createObjectURL(blob);
    if (currentExam.question_paper.content_type === 'application/pdf' && window.pdfjsLib) {
      const arrayBuf = await blob.arrayBuffer();
      pdfDoc = await pdfjsLib.getDocument({ data: arrayBuf }).promise;
      pdfPageNum = 1;
      document.getElementById('pdf-controls').style.display = 'flex';
      viewer.innerHTML = '<canvas id="pdf-canvas" style="width:100%;border:1px solid var(--border);border-radius:8px;"></canvas>';
      document.getElementById('pdf-prev').onclick = () => { if (pdfPageNum > 1) { pdfPageNum--; renderPdfPage(); } };
      document.getElementById('pdf-next').onclick = () => { if (pdfPageNum < pdfDoc.numPages) { pdfPageNum++; renderPdfPage(); } };
      await renderPdfPage();
    } else if (currentExam.question_paper.content_type === 'application/pdf') {
      viewer.innerHTML = `<iframe src="${url}" style="width:100%;height:560px;border:none;border-radius:8px;"></iframe>`;
    } else {
      viewer.innerHTML = `<img src="${url}" alt="Question Paper" style="width:100%;border-radius:8px;border:1px solid var(--border);"/>`;
    }
  } catch (err) {
    viewer.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
  }
}

async function renderPdfPage() {
  const page = await pdfDoc.getPage(pdfPageNum);
  const viewport = page.getViewport({ scale: 1.4 });
  const canvas = document.getElementById('pdf-canvas');
  const ctx = canvas.getContext('2d');
  canvas.height = viewport.height;
  canvas.width = viewport.width;
  await page.render({ canvasContext: ctx, viewport }).promise;
  document.getElementById('pdf-page-info').textContent = `${pdfPageNum} / ${pdfDoc.numPages}`;
}

async function startExam() {
  try {
    currentSubmission = await api.post(`/exams/${currentExam.id}/submissions`);
    showToast('Examination started. You can now upload your handwritten pages.', 'success');
    renderSubmissionArea();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function bindUploadHandlers() {
  const dz = document.getElementById('dropzone');
  const filePicker = document.getElementById('file-picker');
  const cameraPicker = document.getElementById('camera-picker');

  dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('dragover'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
  dz.addEventListener('drop', (e) => {
    e.preventDefault();
    dz.classList.remove('dragover');
    if (e.dataTransfer.files.length) handleFilesUpload(e.dataTransfer.files);
  });
  filePicker.onchange = () => { if (filePicker.files.length) handleFilesUpload(filePicker.files); filePicker.value = ''; };
  cameraPicker.onchange = () => { if (cameraPicker.files.length) handleFilesUpload(cameraPicker.files); cameraPicker.value = ''; };

  document.getElementById('open-confirm-submit-btn').onclick = openConfirmModal;
  document.getElementById('close-confirm-modal').onclick = () => document.getElementById('confirm-submit-modal').classList.remove('open');
  document.getElementById('cancel-final-submit').onclick = () => document.getElementById('confirm-submit-modal').classList.remove('open');
  document.getElementById('final-submit-btn').onclick = finalizeSubmission;
}

async function handleFilesUpload(fileList) {
  if (!currentSubmission || currentSubmission.status !== 'in_progress') return;
  const fd = new FormData();
  for (const f of fileList) {
    if (!['image/jpeg', 'image/png'].includes(f.type) && !/\.(jpe?g|png)$/i.test(f.name)) {
      showToast(`Skipped unsupported file: ${f.name}`, 'warning');
      continue;
    }
    fd.append('files', f);
  }
  if (!fd.has('files')) return;

  const pWrap = document.getElementById('upload-progress-wrap');
  const pFill = document.getElementById('upload-fill');
  const pPct = document.getElementById('upload-pct');
  pWrap.style.display = 'block';
  pFill.style.width = '0%';

  try {
    await api.uploadWithProgress(`/submissions/${currentSubmission.id}/images`, fd, (pct) => {
      pFill.style.width = `${pct}%`;
      pPct.textContent = `${pct}%`;
    });
    showToast('Answer-sheet page(s) uploaded!', 'success');
    currentSubmission = await api.get(`/submissions/${currentSubmission.id}`);
    renderSubmissionArea();
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    setTimeout(() => { pWrap.style.display = 'none'; }, 500);
  }
}

async function renderSubmissionArea() {
  document.getElementById('start-exam-box').style.display = 'none';
  document.getElementById('upload-workspace').style.display = 'block';
  document.getElementById('sub-status-badge').innerHTML = statusBadge(currentSubmission.status);

  const editable = currentSubmission.status === 'in_progress';
  document.getElementById('upload-controls-wrap').style.display = editable ? 'block' : 'none';
  document.getElementById('open-confirm-submit-btn').style.display =
    editable && currentSubmission.images.length > 0 ? 'inline-flex' : 'none';
  document.getElementById('page-count-label').textContent =
    `${currentSubmission.images.length} page${currentSubmission.images.length === 1 ? '' : 's'} uploaded`;

  const grid = document.getElementById('uploaded-sheets-grid');
  if (!currentSubmission.images.length) {
    grid.innerHTML = '<div class="empty-state" style="grid-column:1/-1;">No handwritten pages uploaded yet.</div>';
    return;
  }

  grid.innerHTML = '';
  for (let idx = 0; idx < currentSubmission.images.length; idx++) {
    const img = currentSubmission.images[idx];
    const url = await getCachedImageUrl(currentSubmission.id, img.id);
    const card = document.createElement('div');
    card.className = 'sheet-card';
    card.innerHTML = `
      <img src="${url}" alt="Page ${img.page_number}"/>
      <div class="sheet-card-footer">
        <strong>Page ${img.page_number}</strong>
        ${editable ? `
          <div class="flex gap-2">
            <button class="btn btn-outline btn-sm" style="padding:3px 7px;" title="Move Earlier" ${idx === 0 ? 'disabled' : ''} data-move="-1">←</button>
            <button class="btn btn-outline btn-sm" style="padding:3px 7px;" title="Move Later" ${idx === currentSubmission.images.length - 1 ? 'disabled' : ''} data-move="1">→</button>
            <button class="btn btn-danger btn-sm" style="padding:3px 7px;" title="Remove Page" data-del="1">✕</button>
          </div>` : `<span class="text-muted">${Math.round(img.file_size_bytes / 1024)} KB</span>`}
      </div>`;

    if (editable) {
      card.querySelectorAll('[data-move]').forEach((btn) => {
        btn.onclick = () => reorderPage(idx, idx + Number(btn.dataset.move));
      });
      card.querySelector('[data-del]').onclick = () => deletePage(img.id);
    }
    grid.appendChild(card);
  }
}

async function getCachedImageUrl(subId, imgId) {
  const key = `${subId}_${imgId}`;
  if (objectUrlCache.has(key)) return objectUrlCache.get(key);
  const url = await api.fetchProtectedObjectUrl(`/submissions/${subId}/images/${imgId}/file`);
  objectUrlCache.set(key, url);
  return url;
}

async function reorderPage(fromIdx, toIdx) {
  const ids = currentSubmission.images.map((i) => i.id);
  const [moved] = ids.splice(fromIdx, 1);
  ids.splice(toIdx, 0, moved);
  try {
    currentSubmission.images = await api.put(`/submissions/${currentSubmission.id}/images/reorder`, { image_ids: ids });
    renderSubmissionArea();
    showToast('Page order updated.', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function deletePage(imageId) {
  const ok = await confirmDialog('Remove Page', 'Remove this uploaded handwritten page from your submission?', 'Remove');
  if (!ok) return;
  try {
    await api.del(`/submissions/${currentSubmission.id}/images/${imageId}`);
    currentSubmission = await api.get(`/submissions/${currentSubmission.id}`);
    renderSubmissionArea();
    showToast('Page removed.', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function openConfirmModal() {
  const grid = document.getElementById('confirm-pages-grid');
  grid.innerHTML = '';
  for (const img of currentSubmission.images) {
    const url = await getCachedImageUrl(currentSubmission.id, img.id);
    const card = document.createElement('div');
    card.className = 'sheet-card';
    card.innerHTML = `<img src="${url}" style="height:170px;"/><div class="sheet-card-footer"><strong>Page ${img.page_number}</strong><span class="text-muted">${escapeHtml(img.original_filename)}</span></div>`;
    grid.appendChild(card);
  }
  document.getElementById('confirm-submit-modal').classList.add('open');
}

async function finalizeSubmission() {
  const btn = document.getElementById('final-submit-btn');
  btn.disabled = true;
  btn.textContent = 'Submitting...';
  try {
    currentSubmission = await api.post(`/submissions/${currentSubmission.id}/submit`);
    document.getElementById('confirm-submit-modal').classList.remove('open');
    showToast('Answer sheet submitted successfully!', 'success');
    renderSubmissionArea();
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Confirm & Submit Permanently';
  }
}
