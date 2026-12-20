/**
 * ExamFlow Student Examination Page — Serial Question-by-Question Handwritten Upload
 */
let currentExam = null;
let currentSubmission = null;
let pdfDoc = null;
let pdfPageNum = 1;
let paperLoaded = false;
const objectUrlCache = new Map();

document.addEventListener('DOMContentLoaded', async () => {
  const user = await initProtectedPage(['student'], 'Examination Workspace');
  if (!user) return;

  const examId = new URLSearchParams(window.location.search).get('exam_id');
  if (!examId) {
    showToast('Missing examination ID.', 'error');
    window.location.href = '/pages/student-dashboard.html';
    return;
  }

  if (window.pdfjsLib) {
    pdfjsLib.GlobalWorkerOptions.workerSrc =
      'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  }

  document.getElementById('open-confirm-submit-btn').onclick = openConfirmModal;
  document.getElementById('close-confirm-modal').onclick = () =>
    document.getElementById('confirm-submit-modal').classList.remove('open');
  document.getElementById('cancel-final-submit').onclick = () =>
    document.getElementById('confirm-submit-modal').classList.remove('open');
  document.getElementById('final-submit-btn').onclick = finalizeSubmission;

  await loadExamAndState(examId);
});

async function loadExamAndState(examId) {
  try {
    currentExam = await api.get(`/exams/${examId}`);
    renderExamHeader();
    setupQuestionPaperToggle();

    if (currentExam.my_submission_id) {
      currentSubmission = await api.get(`/submissions/${currentExam.my_submission_id}`);
      document.getElementById('start-exam-box').style.display = 'none';
    } else if (currentExam.time_phase === 'active' && currentExam.status === 'published') {
      document.getElementById('start-exam-box').style.display = 'block';
      document.getElementById('start-exam-btn').onclick = startExam;
    } else {
      document.getElementById('start-exam-box').style.display = 'block';
      document.getElementById('start-exam-box').innerHTML =
        `<div class="empty-state">Examination is currently <strong>${escapeHtml(currentExam.time_phase)}</strong> and not open for new submissions.</div>`;
    }

    await renderSerialQuestions();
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

function setupQuestionPaperToggle() {
  if (!currentExam.has_question_paper) return;
  const card = document.getElementById('full-paper-card');
  const viewer = document.getElementById('question-paper-viewer');
  const btn = document.getElementById('toggle-paper-btn');
  card.style.display = 'block';

  btn.onclick = async () => {
    const isHidden = viewer.style.display === 'none';
    viewer.style.display = isHidden ? 'block' : 'none';
    btn.textContent = isHidden ? 'Hide Question Paper' : 'Show Question Paper';
    if (isHidden && !paperLoaded) {
      paperLoaded = true;
      await loadQuestionPaper();
    }
  };
}

async function loadQuestionPaper() {
  const viewer = document.getElementById('question-paper-viewer');
  viewer.innerHTML = '<div class="spinner"></div>';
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
    document.getElementById('start-exam-box').style.display = 'none';
    showToast('Examination started! Upload your handwritten answer under each question below.', 'success');
    await renderSerialQuestions();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function getCachedImageUrl(subId, imgId) {
  const key = `${subId}_${imgId}`;
  if (objectUrlCache.has(key)) return objectUrlCache.get(key);
  const url = await api.fetchProtectedObjectUrl(`/submissions/${subId}/images/${imgId}/file`);
  objectUrlCache.set(key, url);
  return url;
}

async function renderSerialQuestions() {
  const container = document.getElementById('serial-questions-container');
  const badge = document.getElementById('sub-status-badge');
  const submitBar = document.getElementById('submit-bar-card');

  const editable = currentSubmission && currentSubmission.status === 'in_progress';
  if (currentSubmission) {
    badge.innerHTML = statusBadge(currentSubmission.status);
    submitBar.style.display = editable ? 'block' : 'none';
    const totalPages = currentSubmission.images.length;
    document.getElementById('page-count-label').textContent =
      `${totalPages} handwritten page${totalPages === 1 ? '' : 's'} uploaded`;
    document.getElementById('open-confirm-submit-btn').disabled = totalPages === 0;
  } else {
    badge.innerHTML = '';
    submitBar.style.display = 'none';
  }

  const questions = (currentExam.questions && currentExam.questions.length)
    ? [...currentExam.questions].sort((a, b) => a.question_number - b.question_number)
    : [{ id: null, question_number: 1, label: 'Answer Sheet', question_text: 'Upload your handwritten answer pages for this examination.', max_marks: currentExam.total_marks }];

  container.innerHTML = '';

  for (const q of questions) {
    const qImages = currentSubmission
      ? currentSubmission.images.filter((img) => img.exam_question_id === q.id)
      : [];

    const card = document.createElement('div');
    card.className = 'card mb-4';
    card.innerHTML = `
      <div class="card-header" style="margin-bottom:10px;">
        <div>
          <span class="badge badge-primary" style="margin-right:8px;">Question ${q.question_number}</span>
          <strong style="font-size:1.05rem;">${escapeHtml(q.label)}</strong>
        </div>
        <span class="badge badge-neutral">${q.max_marks} Marks</span>
      </div>
      ${q.question_text ? `<div style="padding:14px 16px;background:var(--surface-alt);border-radius:8px;margin-bottom:16px;white-space:pre-wrap;font-size:0.96rem;">${escapeHtml(q.question_text)}</div>` : ''}
      ${editable ? `
        <div class="dropzone q-dropzone" data-qid="${q.id ?? ''}" style="padding:22px 16px;">
          <div style="font-weight:600;margin-bottom:4px;">📤 Upload Your Answer for Question ${q.question_number}</div>
          <div class="text-sm text-muted">Drag & drop handwritten page photos (JPG/PNG) or pick from device / camera</div>
          <div class="flex gap-2 mt-3" style="justify-content:center;flex-wrap:wrap;">
            <label class="btn btn-primary btn-sm" style="cursor:pointer;">
              Choose Answer Photos
              <input type="file" class="q-file-picker" accept="image/jpeg,image/png" multiple hidden/>
            </label>
            <label class="btn btn-secondary btn-sm" style="cursor:pointer;">
              📷 Take Photo
              <input type="file" class="q-camera-picker" accept="image/*" capture="environment" hidden/>
            </label>
          </div>
          <div class="q-progress-wrap" style="display:none;margin-top:12px;">
            <div class="progress-bar"><div class="progress-fill q-progress-fill"></div></div>
          </div>
        </div>` : (!currentSubmission ? '<div class="text-sm text-muted">Click "Start Examination" above to upload your answer for this question.</div>' : '')}
      <div class="sheet-grid q-sheets-grid" style="margin-top:14px;"></div>
    `;

    // Bind upload events for this specific question
    if (editable) {
      const dz = card.querySelector('.q-dropzone');
      const fp = card.querySelector('.q-file-picker');
      const cp = card.querySelector('.q-camera-picker');
      const pWrap = card.querySelector('.q-progress-wrap');
      const pFill = card.querySelector('.q-progress-fill');

      dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('dragover'); });
      dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
      dz.addEventListener('drop', (e) => {
        e.preventDefault();
        dz.classList.remove('dragover');
        if (e.dataTransfer.files.length) uploadForQuestion(q.id, e.dataTransfer.files, pWrap, pFill);
      });
      fp.onchange = () => { if (fp.files.length) uploadForQuestion(q.id, fp.files, pWrap, pFill); fp.value = ''; };
      cp.onchange = () => { if (cp.files.length) uploadForQuestion(q.id, cp.files, pWrap, pFill); cp.value = ''; };
    }

    // Render uploaded answer photos for this question
    const grid = card.querySelector('.q-sheets-grid');
    if (qImages.length === 0) {
      if (currentSubmission) {
        grid.innerHTML = `<div class="text-sm text-muted" style="grid-column:1/-1;">No answer photo uploaded for Question ${q.question_number} yet.</div>`;
      }
    } else {
      for (const img of qImages) {
        const globalIdx = currentSubmission.images.findIndex((x) => x.id === img.id);
        const url = await getCachedImageUrl(currentSubmission.id, img.id);
        const tile = document.createElement('div');
        tile.className = 'sheet-card';
        tile.innerHTML = `
          <img src="${url}" alt="Page ${img.page_number}"/>
          <div class="sheet-card-footer">
            <strong>Page ${img.page_number}</strong>
            ${editable ? `
              <div class="flex gap-2">
                <button class="btn btn-outline btn-sm" style="padding:3px 7px;" title="Move Earlier" ${globalIdx === 0 ? 'disabled' : ''} data-move="-1">←</button>
                <button class="btn btn-outline btn-sm" style="padding:3px 7px;" title="Move Later" ${globalIdx === currentSubmission.images.length - 1 ? 'disabled' : ''} data-move="1">→</button>
                <button class="btn btn-danger btn-sm" style="padding:3px 7px;" title="Remove" data-del="1">✕</button>
              </div>` : `<span class="text-muted">${Math.round(img.file_size_bytes / 1024)} KB</span>`}
          </div>`;
        if (editable) {
          tile.querySelectorAll('[data-move]').forEach((b) => {
            b.onclick = () => reorderPage(globalIdx, globalIdx + Number(b.dataset.move));
          });
          tile.querySelector('[data-del]').onclick = () => deletePage(img.id);
        }
        grid.appendChild(tile);
      }
    }

    container.appendChild(card);
  }

  // Also show any unlinked legacy images if present
  if (currentSubmission) {
    const qIds = new Set(questions.map((q) => q.id));
    const extras = currentSubmission.images.filter((img) => !qIds.has(img.exam_question_id));
    if (extras.length > 0) {
      const extraCard = document.createElement('div');
      extraCard.className = 'card mb-4';
      extraCard.innerHTML = '<h3 class="card-title mb-3">Additional Uploaded Pages</h3><div class="sheet-grid" id="extra-grid"></div>';
      const eg = extraCard.querySelector('#extra-grid');
      for (const img of extras) {
        const url = await getCachedImageUrl(currentSubmission.id, img.id);
        const tile = document.createElement('div');
        tile.className = 'sheet-card';
        tile.innerHTML = `<img src="${url}" alt="Page ${img.page_number}"/><div class="sheet-card-footer"><strong>Page ${img.page_number}</strong></div>`;
        eg.appendChild(tile);
      }
      container.appendChild(extraCard);
    }
  }
}

async function uploadForQuestion(questionId, fileList, pWrap, pFill) {
  if (!currentSubmission || currentSubmission.status !== 'in_progress') return;
  const fd = new FormData();
  if (questionId !== null && questionId !== undefined) {
    fd.append('exam_question_id', String(questionId));
  }
  for (const f of fileList) {
    if (!['image/jpeg', 'image/png'].includes(f.type) && !/\.(jpe?g|png)$/i.test(f.name)) {
      showToast(`Skipped unsupported file: ${f.name}`, 'warning');
      continue;
    }
    fd.append('files', f);
  }
  if (!fd.has('files')) return;

  pWrap.style.display = 'block';
  pFill.style.width = '0%';
  try {
    await api.uploadWithProgress(`/submissions/${currentSubmission.id}/images`, fd, (pct) => {
      pFill.style.width = `${pct}%`;
    });
    showToast('Answer photo(s) uploaded!', 'success');
    currentSubmission = await api.get(`/submissions/${currentSubmission.id}`);
    await renderSerialQuestions();
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    setTimeout(() => { pWrap.style.display = 'none'; }, 400);
  }
}

async function reorderPage(fromIdx, toIdx) {
  const ids = currentSubmission.images.map((i) => i.id);
  const [moved] = ids.splice(fromIdx, 1);
  ids.splice(toIdx, 0, moved);
  try {
    currentSubmission.images = await api.put(`/submissions/${currentSubmission.id}/images/reorder`, { image_ids: ids });
    await renderSerialQuestions();
    showToast('Page order updated.', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function deletePage(imageId) {
  const ok = await confirmDialog('Remove Page', 'Remove this uploaded handwritten page?', 'Remove');
  if (!ok) return;
  try {
    await api.del(`/submissions/${currentSubmission.id}/images/${imageId}`);
    currentSubmission = await api.get(`/submissions/${currentSubmission.id}`);
    await renderSerialQuestions();
    showToast('Page removed.', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function openConfirmModal() {
  const grid = document.getElementById('confirm-pages-grid');
  grid.innerHTML = '';
  const qMap = new Map((currentExam.questions || []).map((q) => [q.id, `Q${q.question_number}`]));
  for (const img of currentSubmission.images) {
    const url = await getCachedImageUrl(currentSubmission.id, img.id);
    const qTag = qMap.get(img.exam_question_id) ? `${qMap.get(img.exam_question_id)} • ` : '';
    const card = document.createElement('div');
    card.className = 'sheet-card';
    card.innerHTML = `<img src="${url}" style="height:170px;"/><div class="sheet-card-footer"><strong>${qTag}Page ${img.page_number}</strong><span class="text-muted">${escapeHtml(img.original_filename)}</span></div>`;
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
    await renderSerialQuestions();
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Confirm & Submit Permanently';
  }
}
