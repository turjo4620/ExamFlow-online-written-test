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
  document.getElementById('save-q-scheme-btn').onclick = saveQuestionScheme;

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
                <td><strong>${escapeHtml(e.title)}</strong><div class="text-sm text-muted">${escapeHtml(e.subject)} • ${escapeHtml(e.department)}</div></td>
                <td class="text-sm">${formatDateTime(e.start_time)}<div class="text-muted">to ${formatDateTime(e.end_time)}</div></td>
                <td><strong>${e.total_marks}</strong> (${e.questions.length} Qs)</td>
                <td>${e.has_question_paper ? '<span class="badge badge-success">Uploaded</span>' : '<span class="badge badge-warning">None</span>'}</td>
                <td>${statusBadge(e.status)}</td>
                <td><button class="btn btn-outline btn-sm" onclick="viewParticipants(${e.id})">${e.submission_count} view</button></td>
                <td>
                  <div class="flex gap-2" style="flex-wrap:wrap;">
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
    const now = new Date();
    const end = new Date(now.getTime() + 2 * 60 * 60 * 1000);
    document.getElementById('ex-start').value = toLocalInputValue(now.toISOString());
    document.getElementById('ex-end').value = toLocalInputValue(end.toISOString());
  }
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

function openPaperModal(examId) {
  activeExamForPaper = examsCache.find((x) => x.id === examId);
  document.getElementById('paper-modal-title').textContent = `Paper & Scheme — ${activeExamForPaper.title}`;
  const info = document.getElementById('current-paper-info');
  const hasQp = activeExamForPaper.has_question_paper;
  info.textContent = hasQp
    ? `Current file: ${activeExamForPaper.question_paper.original_filename} (${Math.round(activeExamForPaper.question_paper.file_size_bytes / 1024)} KB)`
    : 'No question paper uploaded yet.';
  document.getElementById('qp-preview-btn').style.display = hasQp ? 'inline-flex' : 'none';
  document.getElementById('qp-remove-btn').style.display = hasQp ? 'inline-flex' : 'none';

  const rowsWrap = document.getElementById('q-scheme-rows');
  rowsWrap.innerHTML = '';
  (activeExamForPaper.questions || []).forEach((q) => addQuestionRow(q.question_number, q.label, q.max_marks));
  document.getElementById('paper-modal').classList.add('open');
}

function addQuestionRow(num = null, label = '', maxMarks = 5) {
  const wrap = document.getElementById('q-scheme-rows');
  const nextNum = num || wrap.children.length + 1;
  const row = document.createElement('div');
  row.className = 'flex gap-2 mb-3 items-center q-row';
  row.innerHTML = `
    <input class="form-control" type="number" min="1" value="${nextNum}" style="width:74px;" placeholder="#"/>
    <input class="form-control" value="${escapeHtml(label || `Question ${nextNum}`)}" placeholder="Question label"/>
    <input class="form-control" type="number" step="0.5" min="0.5" value="${maxMarks}" style="width:105px;" placeholder="Max"/>
    <button type="button" class="btn btn-danger btn-sm" onclick="this.parentElement.remove()">✕</button>`;
  wrap.appendChild(row);
}

async function saveQuestionScheme() {
  const rows = [...document.querySelectorAll('#q-scheme-rows .q-row')];
  const questions = rows.map((r) => {
    const inputs = r.querySelectorAll('input');
    return {
      question_number: Number(inputs[0].value),
      label: inputs[1].value.trim(),
      max_marks: Number(inputs[2].value),
    };
  });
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
