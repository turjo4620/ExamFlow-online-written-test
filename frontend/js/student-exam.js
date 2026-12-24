/**
 * ExamFlow Student Examination Page — Serial Question-by-Question Handwritten Upload
 */
let currentExam = null;
let currentSubmission = null;
let pdfDoc = null;
let pdfPageNum = 1;
let paperLoaded = false;
let isPreviewMode = false;
let mcqQuestions = [];
const mcqSelected = new Map();
const objectUrlCache = new Map();

document.addEventListener('DOMContentLoaded', async () => {
  const user = await initProtectedPage(['student', 'teacher', 'super_admin'], 'Examination Workspace');
  if (!user) return;
  isPreviewMode = user.role !== 'student';
  if (isPreviewMode) {
    const backBtn = document.querySelector('a[href="/pages/student-dashboard.html"]');
    if (backBtn) {
      backBtn.href = '/pages/teacher-exams.html';
      backBtn.textContent = '← Back to Manage Exams';
    }
    const banner = document.getElementById('teacher-preview-banner');
    if (banner) banner.style.display = 'block';
  }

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

    if (isPreviewMode) {
      document.getElementById('start-exam-box').style.display = 'none';
      document.getElementById('sub-status-badge').innerHTML = '<span class="badge badge-primary">👁️ Teacher Preview</span>';
    } else if (currentExam.my_submission_id) {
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

    renderSolutionCard();
    if (currentExam.exam_type === 'mcq') {
      document.getElementById('serial-questions-container').style.display = 'none';
      document.getElementById('submit-bar-card').style.display = 'none';
      document.getElementById('mcq-exam-container').style.display = 'block';
      if (currentExam.my_submission_id || (currentExam.time_phase === 'active' && currentExam.status === 'published')) {
        const startText = document.querySelector('#start-exam-box p');
        if (startText) startText.textContent = 'Select the best option (A, B, C, or D) for each question. Once submitted, your result will be published by your teacher and you will be notified.';
        const startBtn = document.getElementById('start-exam-btn');
        if (startBtn) startBtn.textContent = 'Start MCQ Examination';
      }
      await renderMcqWorkspace();
    } else {
      await renderSerialQuestions();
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
    renderSolutionCard();
    if (currentExam.exam_type === 'mcq') {
      showToast('MCQ Examination started! Choose your answers and submit when ready.', 'success');
      await renderMcqWorkspace();
    } else {
      showToast('Examination started! Upload your handwritten answer under each question below.', 'success');
      await renderSerialQuestions();
    }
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

  if (!isPreviewMode && currentSubmission && currentSubmission.status !== 'in_progress') {
    const banner = document.createElement('div');
    banner.className = 'card mb-4';
    if (currentSubmission.is_published) {
      banner.style.borderLeft = '4px solid #10b981';
      banner.innerHTML = `
        <div class="flex justify-between items-center" style="flex-wrap:wrap;gap:12px;">
          <div>
            <strong style="font-size:1rem;">✅ Result Published</strong>
            <div class="text-sm text-muted" style="margin-top:3px;">Your teacher has published your result and unlocked the Official Solution PDF (if attached).</div>
          </div>
          <a class="btn btn-success btn-sm" href="/pages/student-results.html?result_id=${currentSubmission.result_id}">View Published Result</a>
        </div>`;
    } else {
      banner.style.borderLeft = '4px solid #f59e0b';
      banner.innerHTML = `
        <div>
          <strong style="font-size:1rem;">⏳ Submission Received — Result Pending</strong>
          <div class="text-sm text-muted" style="margin-top:4px;">Your handwritten answer sheet has been submitted successfully. Your result will be published soon by your teacher, and you will be notified once it is ready. The Official Solution PDF (if attached) will also unlock once your result is published.</div>
        </div>`;
    }
    container.appendChild(banner);
  }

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
        </div>` : (isPreviewMode ? '<div class="dropzone" style="padding:18px 14px;opacity:0.75;pointer-events:none;"><div style="font-weight:600;">📤 Student Answer Upload Box (Preview Only)</div><div class="text-sm text-muted">Students will upload their handwritten answer photos for this question here.</div></div>' : (!currentSubmission ? '<div class="text-sm text-muted">Click "Start Examination" above to upload your answer for this question.</div>' : ''))}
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
    renderMathSafe(card);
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
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(f.type) && !/\.(jpe?g|png|webp)$/i.test(f.name)) {
      showToast(`Skipped unsupported file: ${f.name}`, 'warning');
      continue;
    }
    const prepared = await compressHandwrittenImage(f);
    fd.append('files', prepared, prepared.name);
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
    renderSolutionCard();
    await renderSerialQuestions();
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Confirm & Submit Permanently';
  }
}


/**
 * Gentle high-quality client-side image compressor for handwritten answer sheets.
 * Keeps handwriting sharp (max 2000px, JPEG quality 0.88) while trimming multi-MB bloat.
 */
async function compressHandwrittenImage(file) {
  try {
    if (!file || file.size < 450 * 1024) return file;
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = dataUrl;
    });
    const maxDim = 2000;
    let w = img.naturalWidth || img.width;
    let h = img.naturalHeight || img.height;
    if (w > maxDim || h > maxDim) {
      const ratio = Math.min(maxDim / w, maxDim / h);
      w = Math.round(w * ratio);
      h = Math.round(h * ratio);
    }
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88));
    if (!blob || blob.size >= file.size) return file;
    const baseName = (file.name || 'answer_page').replace(/\.[^.]+$/, '');
    return new File([blob], `${baseName}.jpg`, { type: 'image/jpeg' });
  } catch {
    return file;
  }
}

function renderMathSafe(el, attempt = 0) {
  if (!el) return;
  if (window.renderMathInElement) {
    try {
      renderMathInElement(el, {
        delimiters: [
          { left: '$$', right: '$$', display: true },
          { left: '$', right: '$', display: false },
          { left: '\\(', right: '\\)', display: false },
          { left: '\\[', right: '\\]', display: true },
        ],
        ignoredTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code'],
        throwOnError: false,
      });
    } catch {}
  } else if (attempt < 20) {
    setTimeout(() => renderMathSafe(el, attempt + 1), 150);
  }
}

window.addEventListener('load', () => {
  renderMathSafe(document.getElementById('serial-questions-container'));
  renderMathSafe(document.getElementById('mcq-questions-container'));
});


let examTimerInterval = null;
let examAutoSubmitTriggered = false;

function formatCountdown(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

function stopExamTimer() {
  if (examTimerInterval) {
    clearInterval(examTimerInterval);
    examTimerInterval = null;
  }
}

function updateExamTimer() {
  const pill = document.getElementById('exam-timer-pill');
  if (!pill || !currentExam) return;

  if (isPreviewMode) {
    stopExamTimer();
    pill.style.display = 'inline-flex';
    pill.style.background = 'rgba(99,102,241,0.16)';
    pill.style.color = '#c7d2fe';
    pill.style.borderColor = 'rgba(99,102,241,0.45)';
    pill.textContent = `⏱️ ${formatCountdown((Number(currentExam.duration_minutes) || 0) * 60)} (Preview)`;
    return;
  }

  if (!currentSubmission || currentSubmission.status !== 'in_progress') {
    stopExamTimer();
    pill.style.display = 'none';
    return;
  }

  const startedMs = Date.parse(currentSubmission.started_at || '');
  const durationMs = (Number(currentExam.duration_minutes) || 0) * 60 * 1000;
  const scheduleEndMs = Date.parse(currentExam.end_time || '');
  const reopenedMs = Date.parse(currentSubmission.reopened_until || '');
  const isReopenedLive = !Number.isNaN(reopenedMs) && reopenedMs > Date.now();

  let deadlineMs = NaN;
  if (isReopenedLive) {
    deadlineMs = reopenedMs;
  } else {
    const candidateEnds = [];
    if (!Number.isNaN(startedMs) && durationMs > 0) candidateEnds.push(startedMs + durationMs);
    if (!Number.isNaN(scheduleEndMs)) candidateEnds.push(scheduleEndMs);
    if (!candidateEnds.length) {
      pill.style.display = 'none';
      return;
    }
    deadlineMs = Math.min(...candidateEnds);
  }

  const renderTick = () => {
    const remainingSec = Math.floor((deadlineMs - Date.now()) / 1000);
    pill.style.display = 'inline-flex';
    if (remainingSec <= 0) {
      pill.style.background = 'rgba(239,68,68,0.22)';
      pill.style.color = '#fca5a5';
      pill.style.borderColor = 'rgba(239,68,68,0.7)';
      pill.textContent = "⏰ Time's Up!";
      stopExamTimer();
      if (!examAutoSubmitTriggered) {
        examAutoSubmitTriggered = true;
        showToast("⏰ Time is up! Please submit your examination immediately.", 'warning');
      }
      return;
    }
    if (remainingSec <= 120) {
      pill.style.background = 'rgba(239,68,68,0.20)';
      pill.style.color = '#fca5a5';
      pill.style.borderColor = 'rgba(239,68,68,0.65)';
    } else if (remainingSec <= 600) {
      pill.style.background = 'rgba(245,158,11,0.18)';
      pill.style.color = '#fcd34d';
      pill.style.borderColor = 'rgba(245,158,11,0.6)';
    } else {
      pill.style.background = 'rgba(16,185,129,0.16)';
      pill.style.color = '#6ee7b7';
      pill.style.borderColor = 'rgba(16,185,129,0.5)';
    }
    pill.textContent = isReopenedLive ? `🔄 Reopened • Time Left: ${formatCountdown(remainingSec)}` : `⏱️ Time Left: ${formatCountdown(remainingSec)}`;
  };

  stopExamTimer();
  renderTick();
  examTimerInterval = setInterval(renderTick, 1000);
}

function renderSolutionCard() {
  updateExamTimer();
  const card = document.getElementById('solution-paper-card');
  if (!card || !currentExam || !currentExam.has_solution_paper) {
    if (card) card.style.display = 'none';
    return;
  }
  card.style.display = 'block';
  const statusEl = document.getElementById('solution-paper-status');
  const btn = document.getElementById('view-solution-btn');
  const unlocked = isPreviewMode || (currentSubmission && currentSubmission.is_published);

  if (unlocked) {
    statusEl.textContent = isPreviewMode
      ? 'Teacher preview: Official Solution PDF is attached and will unlock for students ONLY after you publish their result.'
      : '✅ Result published! Click below to view or download the official Answer / Solution PDF.';
    btn.style.display = 'inline-flex';
    btn.textContent = '📘 Show Answer / Solution PDF';
    btn.onclick = openSolutionPaper;
  } else if (currentSubmission && currentSubmission.status !== 'in_progress') {
    statusEl.textContent = '⏳ Submission received. This Official Solution PDF is locked until your teacher publishes your result.';
    btn.style.display = 'none';
  } else {
    statusEl.textContent = '🔒 Locked during the exam. This Official Solution PDF will unlock once your teacher publishes your result.';
    btn.style.display = 'none';
  }
}

async function openSolutionPaper() {
  const btn = document.getElementById('view-solution-btn');
  const viewer = document.getElementById('solution-paper-viewer');
  btn.disabled = true;
  btn.textContent = 'Loading Solution...';
  try {
    const blob = await api.fetchProtectedBlob(`/exams/${currentExam.id}/solution-paper/file`);
    const url = URL.createObjectURL(blob);
    viewer.style.display = 'block';
    if (currentExam.solution_paper && currentExam.solution_paper.content_type === 'application/pdf') {
      viewer.innerHTML = `
        <div class="mb-3 flex gap-2">
          <a class="btn btn-primary btn-sm" href="${url}" target="_blank" rel="noopener">Open Solution PDF in New Tab</a>
          <a class="btn btn-outline btn-sm" href="${url}" download="${escapeHtml(currentExam.solution_paper.original_filename || 'Solution.pdf')}">Download PDF</a>
        </div>
        <iframe src="${url}" style="width:100%;height:580px;border:1px solid var(--border);border-radius:8px;"></iframe>`;
    } else {
      viewer.innerHTML = `<img src="${url}" alt="Official Solution" style="width:100%;border-radius:8px;border:1px solid var(--border);"/>`;
    }
    btn.textContent = '📘 Solution Loaded';
  } catch (err) {
    showToast(err.message, 'error');
    btn.textContent = '📘 Show Answer / Solution PDF';
  } finally {
    btn.disabled = false;
  }
}

async function renderMcqWorkspace() {
  const container = document.getElementById('mcq-exam-container');
  const badge = document.getElementById('sub-status-badge');
  if (currentSubmission) badge.innerHTML = statusBadge(currentSubmission.status);

  if (!currentSubmission && !isPreviewMode) {
    container.innerHTML = '';
    return;
  }

  // Already submitted -> show Pending card until teacher publishes; show full review once published
  if (!isPreviewMode && currentSubmission && currentSubmission.status !== 'in_progress') {
    if (!currentSubmission.is_published) {
      renderMcqPendingState(container, null);
      return;
    }
    container.innerHTML = '<div class="spinner"></div>';
    try {
      const reviewData = await api.get(`/submissions/${currentSubmission.id}/mcq/review`);
      renderMcqReview(container, reviewData);
    } catch (err) {
      renderMcqPendingState(container, { message: err.message });
    }
    return;
  }

  // Active MCQ exam -> fetch student questions (without answers)
  container.innerHTML = '<div class="spinner"></div>';
  try {
    mcqQuestions = await api.get(`/exams/${currentExam.id}/mcq/questions`);
    if (!mcqQuestions.length) {
      container.innerHTML = '<div class="empty-state">No MCQ questions have been added to this examination yet.</div>';
      return;
    }

    container.innerHTML = `
      <div id="mcq-list">
        ${mcqQuestions.map((q) => {
          const opts = [
            ['A', q.option_a],
            ['B', q.option_b],
            ['C', q.option_c],
            ['D', q.option_d],
          ];
          return `
            <div class="card mb-4 mcq-q-card" data-qid="${q.id}">
              <div class="card-header" style="margin-bottom:10px;">
                <div>
                  <span class="badge badge-primary" style="margin-right:8px;">Q${q.question_number}</span>
                  <span class="text-sm text-muted">+${q.marks} mark${q.marks === 1 ? '' : 's'}${q.negative_marks > 0 ? ` • −${q.negative_marks} negative` : ''}</span>
                </div>
                <span class="badge badge-neutral mcq-lock-badge" id="mcq-lock-${q.id}">Select Once (Locks)</span>
              </div>
              <div class="mb-3" style="font-size:1rem;font-weight:600;white-space:pre-wrap;">${escapeHtml(q.question_text)}</div>
              <div style="display:grid;gap:8px;">
                ${opts.map(([letter, txt]) => `
                  <label class="mcq-opt-label" style="display:flex;align-items:flex-start;gap:10px;padding:10px 14px;border:1.5px solid var(--border);border-radius:8px;cursor:pointer;background:var(--surface-alt);">
                    <input type="radio" name="mcq_q_${q.id}" value="${letter}" data-qid="${q.id}" style="margin-top:3px;"/>
                    <span><strong>${letter}.</strong> ${escapeHtml(txt)}</span>
                  </label>`).join('')}
              </div>
            </div>`;
        }).join('')}
      </div>
      <div class="card mt-4">
        <div class="flex justify-between items-center" style="flex-wrap:wrap;gap:12px;">
          <div>
            <strong id="mcq-answered-count">0 / ${mcqQuestions.length} questions answered</strong>
            <div class="text-sm text-muted">${isPreviewMode ? 'Teacher Preview Mode — you can test clicking options, but submission is disabled.' : 'Unanswered questions carry 0 marks (no negative marking).'}</div>
          </div>
          <button class="btn btn-success" id="mcq-submit-btn" ${isPreviewMode ? 'disabled' : ''}>${isPreviewMode ? 'Submit Disabled in Preview' : 'Submit MCQ Examination'}</button>
        </div>
      </div>`;

    container.querySelectorAll('input[type="radio"]').forEach((radio) => {
      radio.onchange = () => {
        const qid = Number(radio.dataset.qid);
        if (mcqSelected.has(qid)) return;
        mcqSelected.set(qid, radio.value);
        // Immediately lock all options for this question — cannot change or clear once selected
        const allRadios = container.querySelectorAll(`input[name="mcq_q_${qid}"]`);
        allRadios.forEach((r) => {
          r.disabled = true;
          const lbl = r.closest('.mcq-opt-label');
          if (lbl) {
            lbl.style.cursor = 'not-allowed';
            if (r.checked) {
              lbl.style.borderColor = 'var(--primary)';
              lbl.style.background = 'rgba(79,70,229,0.10)';
            } else {
              lbl.style.opacity = '0.55';
            }
          }
        });
        const lockBadge = document.getElementById(`mcq-lock-${qid}`);
        if (lockBadge) {
          lockBadge.className = 'badge badge-success mcq-lock-badge';
          lockBadge.textContent = `🔒 Locked (${radio.value})`;
        }
        updateMcqCounter();
      };
    });
    if (!isPreviewMode) {
      document.getElementById('mcq-submit-btn').onclick = submitMcqExam;
    }
    renderMathSafe(container);
  } catch (err) {
    container.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
  }
}

function updateMcqCounter() {
  const el = document.getElementById('mcq-answered-count');
  if (el) el.textContent = `${mcqSelected.size} / ${mcqQuestions.length} questions answered`;
}

async function submitMcqExam() {
  const ok = await confirmDialog(
    'Submit MCQ Examination',
    `You answered ${mcqSelected.size} out of ${mcqQuestions.length} questions. Once submitted, you cannot change your answers.`,
    'Submit Permanently'
  );
  if (!ok) return;

  const btn = document.getElementById('mcq-submit-btn');
  btn.disabled = true;
  btn.textContent = 'Submitting...';
  try {
    const answers = mcqQuestions.map((q) => ({
      mcq_question_id: q.id,
      selected_option: mcqSelected.get(q.id) || null,
    }));
    const pendingData = await api.post(`/submissions/${currentSubmission.id}/mcq/submit`, { answers });
    currentSubmission.status = pendingData.status || 'submitted';
    currentSubmission.is_published = false;
    document.getElementById('sub-status-badge').innerHTML = statusBadge(currentSubmission.status);
    showToast('MCQ submitted! Your result will be published soon and you will be notified.', 'success');
    renderSolutionCard();
    renderMcqPendingState(document.getElementById('mcq-exam-container'), pendingData);
  } catch (err) {
    showToast(err.message, 'error');
    btn.disabled = false;
    btn.textContent = 'Submit MCQ Examination';
  }
}


function renderMcqPendingState(container, data) {
  const answeredLine = data && typeof data.answered_count === 'number'
    ? `<div class="flex gap-2 mt-3" style="justify-content:center;flex-wrap:wrap;">
         <span class="badge badge-primary">Answered: ${data.answered_count} / ${data.total_questions}</span>
         <span class="badge badge-neutral">Unanswered: ${data.unanswered_count}</span>
       </div>`
    : '';
  const msg = (data && data.message)
    ? data.message
    : 'Your MCQ answers have been submitted and locked. Your result will be published soon by your teacher, and you will be notified as soon as it is ready.';
  container.innerHTML = `
    <div class="card mb-4" style="border-left:4px solid #f59e0b;text-align:center;padding:34px 24px;">
      <div style="font-size:2.2rem;margin-bottom:8px;">⏳</div>
      <h3 class="card-title" style="margin:0 0 8px;">Submission Received — Result Pending</h3>
      <p class="text-muted" style="max-width:560px;margin:0 auto;line-height:1.6;">${escapeHtml(msg)}</p>
      ${answeredLine}
      <div class="mt-4">
        <a class="btn btn-primary btn-sm" href="/pages/student-dashboard.html">← Back to Dashboard</a>
      </div>
    </div>`;
}

function renderMcqReview(container, data) {
  const solBtnHtml = data.has_solution_paper
    ? `<button class="btn btn-success btn-sm" id="mcq-view-sol-pdf-btn">📘 Show Answer / Solution PDF</button>`
    : '';

  container.innerHTML = `
    <div class="card mb-4" style="border-left:4px solid var(--primary);">
      <div class="flex justify-between items-center" style="flex-wrap:wrap;gap:14px;">
        <div>
          <h3 class="card-title" style="margin:0 0 6px;">🎯 Final Submission Complete — MCQ Result</h3>
          <div class="flex gap-2" style="flex-wrap:wrap;">
            <span class="badge badge-success">✓ Correct: ${data.correct_count}</span>
            <span class="badge badge-danger">✗ Wrong: ${data.wrong_count}</span>
            <span class="badge badge-neutral">— Skipped: ${data.unanswered_count}</span>
          </div>
          <div class="text-sm text-muted mt-2">This attempt is permanently locked. You cannot retake this exam with the same account.</div>
        </div>
        <div style="text-align:right;">
          <div style="font-size:1.7rem;font-weight:800;color:var(--primary);">${data.total_obtained_marks} / ${data.total_max_marks}</div>
          <div class="text-sm text-muted">${data.percentage}% • Grade ${escapeHtml(data.grade)}</div>
        </div>
      </div>
      <div class="flex gap-2 mt-3" style="flex-wrap:wrap;">
        <button class="btn btn-primary btn-sm" id="mcq-show-answer-key-btn">🔑 Show Answer Key</button>
        ${solBtnHtml}
      </div>
    </div>
    <div id="mcq-answer-key-panel" style="display:none;">
      ${data.review.map((r) => {
        const borderCol = r.selected_option === null ? 'var(--border)' : (r.is_correct ? '#16a34a' : '#dc2626');
        const statusTxt = r.selected_option === null
          ? '<span class="badge badge-neutral">Skipped (0)</span>'
          : (r.is_correct
            ? `<span class="badge badge-success">Correct (+${r.marks_awarded})</span>`
            : `<span class="badge badge-danger">Wrong (${r.marks_awarded})</span>`);
        const opts = [['A', r.option_a], ['B', r.option_b], ['C', r.option_c], ['D', r.option_d]];
        return `
          <div class="card mb-3" style="border-left:4px solid ${borderCol};">
            <div class="flex justify-between items-center mb-2">
              <strong>Q${r.question_number}. ${escapeHtml(r.question_text)}</strong>
              ${statusTxt}
            </div>
            <div class="text-sm" style="display:grid;gap:4px;">
              ${opts.map(([l, t]) => {
                const isCorr = l === r.correct_option;
                const isSel = l === r.selected_option;
                const bg = isCorr ? 'rgba(22,163,74,0.12)' : (isSel ? 'rgba(220,38,38,0.1)' : 'transparent');
                return `<div style="padding:5px 8px;border-radius:6px;background:${bg};">
                  <strong>${l}.</strong> ${escapeHtml(t)}
                  ${isCorr ? ' <strong style="color:#16a34a;">✓ Correct Answer</strong>' : ''}
                  ${isSel && !isCorr ? ' <strong style="color:#dc2626;">✗ Your Answer</strong>' : ''}
                </div>`;
              }).join('')}
            </div>
            ${r.explanation ? `<div class="text-sm mt-2" style="padding:8px 10px;background:var(--surface-alt);border-radius:6px;"><strong>Explanation:</strong> ${escapeHtml(r.explanation)}</div>` : ''}
          </div>`;
      }).join('')}
    </div>
  `;

  const keyBtn = document.getElementById('mcq-show-answer-key-btn');
  const keyPanel = document.getElementById('mcq-answer-key-panel');
  if (keyBtn && keyPanel) {
    keyBtn.onclick = () => {
      const hidden = keyPanel.style.display === 'none';
      keyPanel.style.display = hidden ? 'block' : 'none';
      keyBtn.textContent = hidden ? 'Hide Answer Key' : '🔑 Show Answer Key';
      if (hidden) renderMathSafe(keyPanel);
    };
  }

  const solBtn = document.getElementById('mcq-view-sol-pdf-btn');
  if (solBtn) {
    solBtn.onclick = async () => {
      const card = document.getElementById('solution-paper-card');
      if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
      await openSolutionPaper();
    };
  }
}
