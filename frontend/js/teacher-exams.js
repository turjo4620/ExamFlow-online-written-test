let examsCache = [];
let activeExamForPaper = null;

function closeModal(id) { document.getElementById(id).classList.remove('open'); }
function toLocalInputValue(iso) {
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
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

function normalizeBrokenMathText(text) {
  if (!text) return '';
  let s = String(text).replace(/\u200b/g, '').replace(/\u00a0/g, ' ');
  s = s.replace(/(\d)\s*×\s*([234])(?![0-9])/g, '$1x^$2');
  s = s.replace(/([=+\-(\s])×([234])(?![0-9])/g, '$1x^$2');
  s = s.replace(/^×([234])(?![0-9])/gm, 'x^$1');
  s = s.replace(/(?<![0-9])1\s*x\^([234])/g, 'x^$1');
  s = s.replace(/(\([^()]{1,20}\))([234])(?![0-9])/g, '$1^$2');
  s = s.replace(/\b([xyzXYZ])([234])(?![0-9a-zA-Z])/g, '$1^$2');
  s = s.replace(/\b([RQ])([1234])\b/g, '$1_$2');
  s = s.replace(/\s*≤\s*/g, ' ≤ ').replace(/\s*≥\s*/g, ' ≥ ');
  s = s.replace(/[ \t]{2,}/g, ' ');
  return s.trim();
}

function checkEncodingWarnings() {
  const warn = document.getElementById('q-encoding-warning');
  if (!warn) return;
  const rows = [...document.querySelectorAll('#q-scheme-rows .q-row')];
  const hasBadChar = rows.some((r) => (r.querySelector('.q-text')?.value || '').includes('\ufffd'));
  warn.style.display = hasBadChar ? 'block' : 'none';
}

function updateQuestionRowPreview(row) {
  const ta = row.querySelector('.q-text');
  const prev = row.querySelector('.q-latex-preview');
  const badBadge = row.querySelector('.q-bad-badge');
  if (!ta || !prev) return;
  const raw = ta.value || '';
  if (badBadge) badBadge.style.display = raw.includes('\ufffd') ? 'inline-flex' : 'none';
  if (!raw.trim()) {
    prev.style.display = 'none';
    prev.innerHTML = '';
    checkEncodingWarnings();
    return;
  }
  prev.style.display = 'block';
  prev.innerHTML = '<div class="text-sm text-muted" style="margin-bottom:4px;font-size:0.75rem;text-transform:uppercase;letter-spacing:0.04em;">Live Preview (Student View)</div><div class="q-preview-body" style="white-space:pre-wrap;font-size:0.94rem;">' + escapeHtml(raw) + '</div>';
  renderMathSafe(prev.querySelector('.q-preview-body'));
  checkEncodingWarnings();
}

function fixMathSymbolsInRows() {
  const rows = [...document.querySelectorAll('#q-scheme-rows .q-row')];
  let changed = 0;
  rows.forEach((r) => {
    const ta = r.querySelector('.q-text');
    if (!ta) return;
    const before = ta.value;
    const after = normalizeBrokenMathText(before);
    if (after !== before) {
      ta.value = after;
      changed++;
    }
    updateQuestionRowPreview(r);
  });
  showToast(changed > 0 ? `Cleaned math symbols in ${changed} question(s). Review the Live Preview and click Save.` : 'No common broken math symbols found.', changed > 0 ? 'success' : 'info');
}


function togglePasteLatexPanel() {
  const panel = document.getElementById('paste-latex-panel');
  if (!panel) return;
  panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
}

function importPastedLatexQuestions() {
  const raw = (document.getElementById('paste-latex-input')?.value || '').trim();
  if (!raw) return showToast('Paste numbered LaTeX questions first.', 'warning');

  const bnToEn = (s) => s.replace(/[০-৯]/g, (d) => '০১২৩৪৫৬৭৮৯'.indexOf(d));
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const parsed = [];
  let current = null;

  for (const line of lines) {
    const m = line.match(/^(?:(?:Q(?:uestion)?\.?\s*|প্রশ্ন\s*)?(\d+|[০-৯]+)\s*[\.\)\:\-])\s*(.*)$/i);
    if (m) {
      if (current) parsed.push(current);
      let body = m[2].trim();
      let marks = null;
      const mm = body.match(/\[\s*(\d+(?:\.\d+|[০-৯]+)?)\s*(?:marks?|pts?|points?|নম্বর)?\s*\]\s*$/i);
      if (mm) {
        marks = Number(bnToEn(mm[1]));
        body = body.slice(0, mm.index).trim();
      }
      current = { num: Number(bnToEn(m[1])), text: body, marks };
    } else if (current) {
      let extra = line;
      const mm = extra.match(/\[\s*(\d+(?:\.\d+|[০-৯]+)?)\s*(?:marks?|pts?|points?|নম্বর)?\s*\]\s*$/i);
      if (mm && current.marks === null) {
        current.marks = Number(bnToEn(mm[1]));
        extra = extra.slice(0, mm.index).trim();
      }
      if (extra) current.text += '\n' + extra;
    }
  }
  if (current) parsed.push(current);

  if (!parsed.length) {
    return showToast('Could not find numbered questions (start each line with 1., 2., 3., ...).', 'warning');
  }

  const total = activeExamForPaper ? Number(activeExamForPaper.total_marks) : parsed.length * 10;
  const even = Math.round((total / parsed.length) * 100) / 100;
  const wrap = document.getElementById('q-scheme-rows');
  wrap.innerHTML = '';
  let running = 0;
  parsed.forEach((q, idx) => {
    const mVal = q.marks || (idx === parsed.length - 1 ? Math.max(0.5, Math.round((total - running) * 100) / 100) : even);
    running += mVal;
    addQuestionRow(idx + 1, `Question ${idx + 1}`, mVal, q.text);
  });
  checkEncodingWarnings();
  document.getElementById('paste-latex-panel').style.display = 'none';
  showToast(`Imported ${parsed.length} clean LaTeX question(s)! Check Live Preview and click Save.`, 'success');
}

document.addEventListener('DOMContentLoaded', async () => {
  const user = await initProtectedPage(['teacher', 'super_admin'], 'Manage Examinations');
  if (!user) return;

  document.getElementById('new-exam-btn').onclick = () => openExamModal(null);
  document.getElementById('exam-form').onsubmit = saveExamForm;
  document.getElementById('qp-upload-btn').onclick = uploadQuestionPaper;
  document.getElementById('qp-remove-btn').onclick = removeQuestionPaper;
  document.getElementById('qp-preview-btn').onclick = previewQuestionPaper;
  document.getElementById('add-q-row-btn').onclick = () => addQuestionRow();
  document.getElementById('auto-extract-btn').onclick = autoExtractFromPdf;
  document.getElementById('quick-slots-btn').onclick = quickGenerateSlots;
  document.getElementById('save-q-scheme-btn').onclick = saveQuestionScheme;
  const fixBtn = document.getElementById('fix-math-btn');
  if (fixBtn) fixBtn.onclick = fixMathSymbolsInRows;
  const tplBtn = document.getElementById('toggle-paste-latex-btn');
  if (tplBtn) tplBtn.onclick = togglePasteLatexPanel;
  const aplBtn = document.getElementById('apply-paste-latex-btn');
  if (aplBtn) aplBtn.onclick = importPastedLatexQuestions;
  document.getElementById('sol-upload-btn').onclick = uploadSolutionPaper;
  document.getElementById('sol-preview-btn').onclick = previewSolutionPaper;
  document.getElementById('sol-remove-btn').onclick = removeSolutionPaper;
  document.getElementById('mcq-template-btn').onclick = downloadMcqTemplate;
  document.getElementById('mcq-import-btn').onclick = importMcqFile;
  document.getElementById('ex-type').onchange = toggleNegMarksField;

  await loadExams();
});

async function loadExams() {
  try {
    examsCache = await api.get('/exams');
    const wrap = document.getElementById('exams-table-wrap');
    if (!examsCache.length) {
      wrap.innerHTML = '<div class="empty-state">No examinations yet. Click "+ Create Examination".</div>';
      return;
    }
    wrap.innerHTML = `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr><th>Title & Subject</th><th>Schedule</th><th>Marks</th><th>Paper</th><th>Status</th><th>Submissions</th><th>Actions</th></tr>
          </thead>
          <tbody>
            ${examsCache.map((e) => `
              <tr>
                <td>
                  <strong>${escapeHtml(e.title)}</strong>
                  <span class="badge ${e.exam_type === 'mcq' ? 'badge-primary' : 'badge-neutral'}" style="margin-left:6px;">${e.exam_type === 'mcq' ? 'MCQ' : 'Written'}</span>
                  <div class="text-sm text-muted">${escapeHtml(e.subject)} • ${escapeHtml(e.department)}</div>
                </td>
                <td class="text-sm">${formatDateTime(e.start_time)}<div class="text-muted">to ${formatDateTime(e.end_time)}</div></td>
                <td><strong>${e.total_marks}</strong> (${e.exam_type === 'mcq' ? `${e.mcq_count} MCQs` : `${e.questions.length} Qs`})</td>
                <td>
                  ${e.exam_type === 'mcq'
                    ? (e.mcq_count > 0 ? `<span class="badge badge-success">${e.mcq_count} MCQs</span>` : '<span class="badge badge-warning">Import Excel</span>')
                    : (e.has_question_paper ? '<span class="badge badge-success">Question PDF</span>' : '<span class="badge badge-warning">No Q-PDF</span>')}
                  ${e.has_solution_paper ? '<div style="margin-top:4px;"><span class="badge badge-primary">📘 Solution PDF</span></div>' : ''}
                </td>
                <td>${statusBadge(e.status)}</td>
                <td><button class="btn btn-outline btn-sm" onclick="viewParticipants(${e.id})">${e.submission_count} view</button></td>
                <td>
                  <div class="flex gap-2" style="flex-wrap:wrap;">
                    <a class="btn btn-primary btn-sm" href="/pages/student-exam.html?exam_id=${e.id}&preview=1" target="_blank" title="Preview how students see this exam">👁️ Student View</a>
                    <button class="btn btn-secondary btn-sm" onclick="openPaperModal(${e.id})">Paper & Qs</button>
                    <button class="btn btn-outline btn-sm" onclick="openExamModal(${e.id})">Edit</button>
                    ${e.status === 'draft' ? `<button class="btn btn-success btn-sm" onclick="setExamStatus(${e.id},'published')">Publish</button>` : ''}
                    ${e.status === 'published' ? `<button class="btn btn-outline btn-sm" onclick="setExamStatus(${e.id},'closed')">Close</button>` : ''}
                    <button class="btn btn-danger btn-sm" onclick="deleteExam(${e.id})">Del</button>
                  </div>
                </td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>`;
    renderMathSafe(wrap);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function openExamModal(examId) {
  const form = document.getElementById('exam-form');
  form.reset();
  if (examId) {
    const e = examsCache.find((x) => x.id === examId);
    document.getElementById('exam-modal-title').textContent = 'Edit Examination';
    document.getElementById('ex-id').value = e.id;
    document.getElementById('ex-title').value = e.title;
    document.getElementById('ex-subject').value = e.subject;
    document.getElementById('ex-dept').value = e.department;
    document.getElementById('ex-year').value = e.academic_year;
    document.getElementById('ex-section').value = e.section || '';
    document.getElementById('ex-type').value = e.exam_type || 'written';
    document.getElementById('ex-neg-marks').value = e.default_negative_marks ?? 0;
    document.getElementById('ex-status').value = e.status;
    document.getElementById('ex-marks').value = e.total_marks;
    document.getElementById('ex-duration').value = e.duration_minutes;
    document.getElementById('ex-start').value = toLocalInputValue(e.start_time);
    document.getElementById('ex-end').value = toLocalInputValue(e.end_time);
    document.getElementById('ex-desc').value = e.description || '';
    document.getElementById('ex-instructions').value = e.instructions || '';
  } else {
    document.getElementById('exam-modal-title').textContent = 'Create Examination';
    document.getElementById('ex-id').value = '';
    document.getElementById('ex-type').value = 'written';
    document.getElementById('ex-neg-marks').value = '0.25';
    const now = new Date();
    const end = new Date(now.getTime() + 2 * 60 * 60 * 1000);
    document.getElementById('ex-start').value = toLocalInputValue(now.toISOString());
    document.getElementById('ex-end').value = toLocalInputValue(end.toISOString());
  }
  toggleNegMarksField();
  document.getElementById('exam-modal').classList.add('open');
}

async function saveExamForm(ev) {
  ev.preventDefault();
  const id = document.getElementById('ex-id').value;
  const payload = {
    title: document.getElementById('ex-title').value.trim(),
    subject: document.getElementById('ex-subject').value.trim(),
    department: document.getElementById('ex-dept').value.trim(),
    academic_year: document.getElementById('ex-year').value.trim(),
    section: document.getElementById('ex-section').value.trim() || null,
    exam_type: document.getElementById('ex-type').value,
    default_negative_marks: Number(document.getElementById('ex-neg-marks').value) || 0,
    status: document.getElementById('ex-status').value,
    total_marks: Number(document.getElementById('ex-marks').value),
    duration_minutes: Number(document.getElementById('ex-duration').value),
    start_time: new Date(document.getElementById('ex-start').value).toISOString(),
    end_time: new Date(document.getElementById('ex-end').value).toISOString(),
    description: document.getElementById('ex-desc').value.trim() || null,
    instructions: document.getElementById('ex-instructions').value.trim() || null,
  };
  try {
    if (id) await api.patch(`/exams/${id}`, payload);
    else await api.post('/exams', payload);
    showToast(id ? 'Examination updated.' : 'Examination created.', 'success');
    closeModal('exam-modal');
    await loadExams();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function setExamStatus(id, newStatus) {
  try {
    await api.patch(`/exams/${id}`, { status: newStatus });
    showToast(`Examination marked as ${newStatus}.`, 'success');
    await loadExams();
  } catch (err) { showToast(err.message, 'error'); }
}

async function deleteExam(id) {
  const ok = await confirmDialog('Delete Examination', 'Delete this examination permanently?', 'Delete');
  if (!ok) return;
  try {
    await api.del(`/exams/${id}`);
    showToast('Examination deleted.', 'success');
    await loadExams();
  } catch (err) { showToast(err.message, 'error'); }
}

function toggleNegMarksField() {
  const isMcq = document.getElementById('ex-type').value === 'mcq';
  document.getElementById('ex-neg-wrap').style.opacity = isMcq ? '1' : '0.45';
}

async function openPaperModal(examId) {
  activeExamForPaper = examsCache.find((x) => x.id === examId);
  const isMcq = activeExamForPaper.exam_type === 'mcq';
  document.getElementById('paper-modal-title').textContent = `${isMcq ? 'MCQ Bank & Solution' : 'Paper & Scheme'} — ${activeExamForPaper.title}`;

  document.getElementById('written-qp-section').style.display = isMcq ? 'none' : 'block';
  document.getElementById('written-scheme-section').style.display = isMcq ? 'none' : 'block';
  document.getElementById('mcq-import-section').style.display = isMcq ? 'block' : 'none';

  const info = document.getElementById('current-paper-info');
  const hasQp = activeExamForPaper.has_question_paper;
  info.textContent = hasQp
    ? `Current file: ${activeExamForPaper.question_paper.original_filename} (${Math.round(activeExamForPaper.question_paper.file_size_bytes / 1024)} KB)`
    : 'No question paper uploaded yet.';
  document.getElementById('qp-preview-btn').style.display = hasQp ? 'inline-flex' : 'none';
  document.getElementById('qp-remove-btn').style.display = hasQp ? 'inline-flex' : 'none';
  document.getElementById('auto-extract-btn').style.display = (hasQp && activeExamForPaper.question_paper.content_type === 'application/pdf') ? 'inline-flex' : 'none';

  const solInfo = document.getElementById('current-sol-info');
  const hasSol = activeExamForPaper.has_solution_paper;
  solInfo.textContent = hasSol
    ? `Current solution: ${activeExamForPaper.solution_paper.original_filename} (${Math.round(activeExamForPaper.solution_paper.file_size_bytes / 1024)} KB)`
    : 'No solution PDF uploaded yet (optional — unlocks for students only after you publish their result).';
  document.getElementById('sol-preview-btn').style.display = hasSol ? 'inline-flex' : 'none';
  document.getElementById('sol-remove-btn').style.display = hasSol ? 'inline-flex' : 'none';

  if (isMcq) {
    await loadMcqPreview(examId);
  } else {
    const rowsWrap = document.getElementById('q-scheme-rows');
    rowsWrap.innerHTML = '';
    (activeExamForPaper.questions || []).forEach((q) => addQuestionRow(q.question_number, q.label, q.max_marks, q.question_text || "", q.model_answer || "", q.marking_rubric || ""));
    checkEncodingWarnings();
  }
  document.getElementById('paper-modal').classList.add('open');
}

function addQuestionRow(num = null, label = '', maxMarks = 5, questionText = '', modelAnswer = '', markingRubric = '') {
  const wrap = document.getElementById('q-scheme-rows');
  const nextNum = num || wrap.children.length + 1;
  const row = document.createElement('div');
  row.className = 'mb-3 q-row';
  row.style.cssText = 'padding:10px;border:1px solid var(--border);border-radius:8px;background:var(--surface-alt);';
  row.innerHTML = `
    <div class="flex gap-2 mb-3 items-center" style="flex-wrap:wrap;">
      <input class="form-control q-num" type="number" min="1" value="${nextNum}" style="width:70px;" placeholder="#"/>
      <input class="form-control q-label" value="${escapeHtml(label || `Question ${nextNum}`)}" placeholder="Question title (e.g. Question 1)" style="flex:1;min-width:140px;"/>
      <span class="badge badge-warning q-bad-badge" style="display:none;" title="Broken PDF font character detected">⚠️ Check Font</span>
      <input class="form-control q-max" type="number" step="0.5" min="0.5" value="${maxMarks}" style="width:95px;" placeholder="Max"/>
      <button type="button" class="btn btn-danger btn-sm" onclick="this.closest('.q-row').remove(); checkEncodingWarnings();">✕</button>
    </div>
    <textarea class="form-control q-text" style="min-height:68px;" placeholder="Write question prompt with LaTeX (e.g. $y = x^2 - 2x + 2$)...">${escapeHtml(questionText)}</textarea>
    <div class="q-latex-preview" style="display:none;margin-top:8px;padding:10px 12px;border-radius:6px;background:var(--surface);border:1px solid var(--border);"></div>
    <details class="q-rubric-details" style="margin-top:8px;padding:8px 10px;border-radius:6px;background:rgba(16,185,129,0.06);border:1px solid rgba(16,185,129,0.28);" ${(modelAnswer || markingRubric) ? 'open' : ''}>
      <summary class="text-sm" style="cursor:pointer;font-weight:600;color:#6ee7b7;">📘 Official Model Answer & Partial Marking Guide (Teacher Only during Evaluation)</summary>
      <div style="margin-top:8px;">
        <label class="text-sm text-muted" style="display:block;margin-bottom:4px;">Model Answer / Solution (LaTeX <code>$...$</code> supported)</label>
        <textarea class="form-control q-model-answer" style="min-height:62px;font-size:0.88rem;" placeholder="Write the step-by-step official answer shown under the student's sheet during evaluation...">${escapeHtml(modelAnswer)}</textarea>
        <div class="q-ans-preview" style="display:none;margin-top:6px;padding:8px 10px;border-radius:6px;background:var(--surface);border:1px solid var(--border);font-size:0.88rem;"></div>
      </div>
      <div style="margin-top:8px;">
        <label class="text-sm text-muted" style="display:block;margin-bottom:4px;">Partial Marking Rubric (one step per line, e.g. <code>সমীকরণ সেটআপ: 2</code>)</label>
        <textarea class="form-control q-marking-rubric" style="min-height:56px;font-size:0.86rem;" placeholder="সমীকরণ সেটআপ: 2&#10;সীমা নির্ণয়: 2&#10;ইন্টিগ্রেশন: 4&#10;চূড়ান্ত উত্তর: 2">${escapeHtml(markingRubric)}</textarea>
      </div>
    </details>`;
  wrap.appendChild(row);
  const ta = row.querySelector('.q-text');
  ta.addEventListener('input', () => updateQuestionRowPreview(row));
  const ansTa = row.querySelector('.q-model-answer');
  const ansPrev = row.querySelector('.q-ans-preview');
  const syncAnsPreview = () => {
    const val = (ansTa.value || '').trim();
    if (!val) { ansPrev.style.display = 'none'; ansPrev.innerHTML = ''; return; }
    ansPrev.style.display = 'block';
    ansPrev.innerHTML = '<div style="white-space:pre-wrap;">' + escapeHtml(val) + '</div>';
    renderMathSafe(ansPrev);
  };
  ansTa.addEventListener('input', syncAnsPreview);
  syncAnsPreview();
  updateQuestionRowPreview(row);
}

async function saveQuestionScheme() {
  const rows = [...document.querySelectorAll('#q-scheme-rows .q-row')];
  const questions = rows.map((r) => ({
    question_number: Number(r.querySelector('.q-num').value),
    label: r.querySelector('.q-label').value.trim(),
    question_text: r.querySelector('.q-text').value.trim() || null,
    model_answer: (r.querySelector('.q-model-answer')?.value || '').trim() || null,
    marking_rubric: (r.querySelector('.q-marking-rubric')?.value || '').trim() || null,
    max_marks: Number(r.querySelector('.q-max').value),
  }));
  try {
    await api.put(`/exams/${activeExamForPaper.id}/questions`, { questions });
    showToast('Question-wise marking scheme saved.', 'success');
    await loadExams();
    openPaperModal(activeExamForPaper.id);
  } catch (err) { showToast(err.message, 'error'); }
}

async function uploadQuestionPaper() {
  const file = document.getElementById('qp-file-input').files[0];
  if (!file) return showToast('Select a PDF or image file first.', 'warning');
  const fd = new FormData();
  fd.append('file', file);
  try {
    await api.uploadWithProgress(`/exams/${activeExamForPaper.id}/question-paper`, fd);
    showToast('Question paper uploaded successfully.', 'success');
    document.getElementById('qp-file-input').value = '';
    await loadExams();
    openPaperModal(activeExamForPaper.id);
  } catch (err) { showToast(err.message, 'error'); }
}

async function previewQuestionPaper() {
  try {
    const url = await api.fetchProtectedObjectUrl(`/exams/${activeExamForPaper.id}/question-paper/file`);
    window.open(url, '_blank', 'noopener,noreferrer');
  } catch (err) { showToast(err.message, 'error'); }
}

async function removeQuestionPaper() {
  try {
    await api.del(`/exams/${activeExamForPaper.id}/question-paper`);
    showToast('Question paper removed.', 'success');
    await loadExams();
    openPaperModal(activeExamForPaper.id);
  } catch (err) { showToast(err.message, 'error'); }
}

async function viewParticipants(examId) {
  const body = document.getElementById('participants-body');
  body.innerHTML = '<div class="spinner"></div>';
  document.getElementById('participants-modal').classList.add('open');
  try {
    const examMeta = examsCache.find((x) => x.id === examId);
    const defaultMins = examMeta ? Number(examMeta.duration_minutes) || 60 : 60;
    const subs = await api.get(`/exams/${examId}/participants`);
    if (!subs.length) {
      body.innerHTML = '<div class="empty-state">No students have started this examination yet.</div>';
      return;
    }
    body.innerHTML = `
      <div class="text-sm text-muted mb-3">কোনো স্টুডেন্ট ফাইনাল সাবমিশন দিতে না পারলে বা পুনরায় আপলোড করতে চাইলে <strong>🔄 Reopen / Make Live</strong> বাটনে ক্লিক করে সময় বাড়িয়ে দাও।</div>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Student</th><th>Status</th><th>Pages</th><th>Score</th><th>Action</th></tr></thead>
          <tbody>
            ${subs.map((s) => {
              const reopenedActive = s.reopened_until && new Date(s.reopened_until) > new Date();
              return `
              <tr>
                <td><strong>${escapeHtml(s.student_name)}</strong><div class="text-sm text-muted">${escapeHtml(s.student_id_number || '')}</div></td>
                <td>
                  ${statusBadge(s.status)}
                  ${reopenedActive ? `<div class="text-sm" style="color:#6ee7b7;margin-top:3px;">Live until ${formatDateTime(s.reopened_until)}</div>` : ''}
                </td>
                <td>${s.image_count}</td>
                <td>${s.obtained_marks !== null ? `${s.obtained_marks}/${s.exam_total_marks}` : '—'}</td>
                <td>
                  <div class="flex gap-2" style="flex-wrap:wrap;">
                    ${s.status !== 'in_progress' ? `<a class="btn btn-primary btn-sm" href="/pages/teacher-evaluate.html?submission_id=${s.id}">Evaluate</a>` : ''}
                    ${!s.is_published ? `<button class="btn btn-success btn-sm" onclick="reopenParticipantSub(${s.id}, ${examId}, ${defaultMins})" title="Make this exam live again for this student">🔄 Reopen</button>` : '<span class="text-sm text-muted">Published</span>'}
                  </div>
                </td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>`;
  } catch (err) { body.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`; }
}

async function reopenParticipantSub(subId, examId, defaultMins = 60) {
  const input = prompt(`এই স্টুডেন্টের জন্য এক্সামটা কত মিনিট লাইভ করতে চাও? (5–10080 মিনিট)`, String(defaultMins));
  if (input === null) return;
  const mins = Math.max(5, Math.min(10080, Math.round(Number(input) || defaultMins)));
  try {
    await api.post(`/submissions/${subId}/reopen`, { extend_minutes: mins });
    showToast(`Exam is live again for this student for ${mins} minutes! Notification sent.`, 'success');
    await viewParticipants(examId);
  } catch (err) {
    showToast(err.message, 'error');
  }
}


async function autoExtractFromPdf() {
  const btn = document.getElementById('auto-extract-btn');
  btn.disabled = true;
  btn.textContent = 'Extracting...';
  try {
    const extracted = await api.post(`/exams/${activeExamForPaper.id}/question-paper/extract-questions`);
    showToast(`Auto-extracted ${extracted.length} questions from PDF!`, 'success');
    await loadExams();
    openPaperModal(activeExamForPaper.id);
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '✨ Auto-Extract from PDF';
  }
}

function quickGenerateSlots() {
  const count = Math.max(1, Math.min(50, Number(document.getElementById('quick-slot-count').value) || 5));
  const total = activeExamForPaper ? activeExamForPaper.total_marks : 50;
  const perQ = Math.round((total / count) * 100) / 100;
  const wrap = document.getElementById('q-scheme-rows');
  wrap.innerHTML = '';
  let running = 0;
  for (let i = 1; i <= count; i++) {
    const m = (i === count) ? Math.max(0.5, Math.round((total - running) * 100) / 100) : perQ;
    running += m;
    addQuestionRow(i, `Question ${i}`, m, `See Question ${i} in the attached question paper above.`);
  }
  showToast(`Generated ${count} question slots. Click "Save Marking Scheme" to apply.`, 'info');
}


async function uploadSolutionPaper() {
  const file = document.getElementById('sol-file-input').files[0];
  if (!file) return showToast('Select a solution PDF or image file first.', 'warning');
  const fd = new FormData();
  fd.append('file', file);
  try {
    await api.uploadWithProgress(`/exams/${activeExamForPaper.id}/solution-paper`, fd);
    showToast('Official Solution PDF uploaded! It will unlock for each student once you publish their result.', 'success');
    document.getElementById('sol-file-input').value = '';
    await loadExams();
    openPaperModal(activeExamForPaper.id);
  } catch (err) { showToast(err.message, 'error'); }
}

async function previewSolutionPaper() {
  try {
    const url = await api.fetchProtectedObjectUrl(`/exams/${activeExamForPaper.id}/solution-paper/file`);
    window.open(url, '_blank', 'noopener,noreferrer');
  } catch (err) { showToast(err.message, 'error'); }
}

async function removeSolutionPaper() {
  try {
    await api.del(`/exams/${activeExamForPaper.id}/solution-paper`);
    showToast('Solution paper removed.', 'success');
    await loadExams();
    openPaperModal(activeExamForPaper.id);
  } catch (err) { showToast(err.message, 'error'); }
}

async function downloadMcqTemplate() {
  try {
    const blob = await api.fetchProtectedBlob('/mcq/template.xlsx');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ExamFlow_MCQ_Template.xlsx';
    document.body.appendChild(a);
    a.click();
    a.remove();
  } catch (err) { showToast(err.message, 'error'); }
}

async function importMcqFile() {
  const file = document.getElementById('mcq-file-input').files[0];
  if (!file) return showToast('Select an Excel (.xlsx) or CSV (.csv) file first.', 'warning');
  const fd = new FormData();
  fd.append('file', file);
  try {
    const imported = await api.uploadWithProgress(`/exams/${activeExamForPaper.id}/mcq/import`, fd);
    showToast(`Imported ${imported.length} MCQ questions! Total marks updated automatically.`, 'success');
    document.getElementById('mcq-file-input').value = '';
    await loadExams();
    openPaperModal(activeExamForPaper.id);
  } catch (err) { showToast(err.message, 'error'); }
}

async function loadMcqPreview(examId) {
  const wrap = document.getElementById('mcq-preview-list');
  wrap.innerHTML = '<div class="spinner"></div>';
  try {
    const qs = await api.get(`/exams/${examId}/mcq/questions`);
    if (!qs.length) {
      wrap.innerHTML = '<div class="empty-state">No MCQ questions imported yet. Download the Excel template and upload your .xlsx file above.</div>';
      return;
    }
    wrap.innerHTML = `
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>#</th><th>Question</th><th>Answer</th><th>Marks / Neg</th></tr></thead>
          <tbody>
            ${qs.map((q) => `
              <tr>
                <td><strong>${q.question_number}</strong></td>
                <td class="text-sm">${escapeHtml(q.question_text)}<div class="text-muted">A) ${escapeHtml(q.option_a)} | B) ${escapeHtml(q.option_b)} | C) ${escapeHtml(q.option_c)} | D) ${escapeHtml(q.option_d)}</div></td>
                <td><span class="badge badge-success">${escapeHtml(q.correct_option)}</span></td>
                <td class="text-sm">+${q.marks} / −${q.negative_marks}</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>`;
  } catch (err) {
    wrap.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
  }
}
