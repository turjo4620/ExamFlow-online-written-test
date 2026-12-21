let examsCache = [];
let activeExamForPaper = null;

function closeModal(id) { document.getElementById(id).classList.remove('open'); }
function toLocalInputValue(iso) {
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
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
    : 'No solution PDF uploaded yet (optional — students can view it immediately after submitting).';
  document.getElementById('sol-preview-btn').style.display = hasSol ? 'inline-flex' : 'none';
  document.getElementById('sol-remove-btn').style.display = hasSol ? 'inline-flex' : 'none';

  if (isMcq) {
    await loadMcqPreview(examId);
  } else {
    const rowsWrap = document.getElementById('q-scheme-rows');
    rowsWrap.innerHTML = '';
    (activeExamForPaper.questions || []).forEach((q) => addQuestionRow(q.question_number, q.label, q.max_marks, q.question_text || ""));
  }
  document.getElementById('paper-modal').classList.add('open');
}

function addQuestionRow(num = null, label = '', maxMarks = 5, questionText = '') {
  const wrap = document.getElementById('q-scheme-rows');
  const nextNum = num || wrap.children.length + 1;
  const row = document.createElement('div');
  row.className = 'mb-3 q-row';
  row.style.cssText = 'padding:10px;border:1px solid var(--border);border-radius:8px;background:var(--surface-alt);';
  row.innerHTML = `
    <div class="flex gap-2 mb-3 items-center">
      <input class="form-control q-num" type="number" min="1" value="${nextNum}" style="width:70px;" placeholder="#"/>
      <input class="form-control q-label" value="${escapeHtml(label || `Question ${nextNum}`)}" placeholder="Question title (e.g. Question 1)"/>
      <input class="form-control q-max" type="number" step="0.5" min="0.5" value="${maxMarks}" style="width:95px;" placeholder="Max"/>
      <button type="button" class="btn btn-danger btn-sm" onclick="this.closest('.q-row').remove()">✕</button>
    </div>
    <textarea class="form-control q-text" style="min-height:58px;" placeholder="Write the full question prompt here (shown to students above their upload box)...">${escapeHtml(questionText)}</textarea>`;
  wrap.appendChild(row);
}

async function saveQuestionScheme() {
  const rows = [...document.querySelectorAll('#q-scheme-rows .q-row')];
  const questions = rows.map((r) => ({
    question_number: Number(r.querySelector('.q-num').value),
    label: r.querySelector('.q-label').value.trim(),
    question_text: r.querySelector('.q-text').value.trim() || null,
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
    window.open(url, '_blank');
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
    const subs = await api.get(`/exams/${examId}/participants`);
    if (!subs.length) {
      body.innerHTML = '<div class="empty-state">No students have started this examination yet.</div>';
      return;
    }
    body.innerHTML = `
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Student</th><th>Status</th><th>Pages</th><th>Score</th><th>Action</th></tr></thead>
          <tbody>
            ${subs.map((s) => `
              <tr>
                <td><strong>${escapeHtml(s.student_name)}</strong><div class="text-sm text-muted">${escapeHtml(s.student_id_number || '')}</div></td>
                <td>${statusBadge(s.status)}</td>
                <td>${s.image_count}</td>
                <td>${s.obtained_marks !== null ? `${s.obtained_marks}/${s.exam_total_marks}` : '—'}</td>
                <td>${s.status !== 'in_progress' ? `<a class="btn btn-primary btn-sm" href="/pages/teacher-evaluate.html?submission_id=${s.id}">Evaluate</a>` : '—'}</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>`;
  } catch (err) { body.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`; }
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
    showToast('Official Solution PDF uploaded! Students will unlock it right after submission.', 'success');
    document.getElementById('sol-file-input').value = '';
    await loadExams();
    openPaperModal(activeExamForPaper.id);
  } catch (err) { showToast(err.message, 'error'); }
}

async function previewSolutionPaper() {
  try {
    const url = await api.fetchProtectedObjectUrl(`/exams/${activeExamForPaper.id}/solution-paper/file`);
    window.open(url, '_blank');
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
